"""
plot_io.py - read and write a PLOT INPUT sheet as a plain grid, and sum up a show for the dashboard.
Used by the app (gui.py). The sheet stays an ordinary Excel file you can keep editing in Excel.

Saving from the app:
  - refuses if the file changed since the app read it, or if Excel has it open;
  - copies the old file to <show>/backups/ first (the last 30 are kept);
  - rewrites the Plot, Notes and Cast tabs (mic cells colored by state) and keeps every other tab.
"""
import copy, glob, os, re, shutil, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
import make_sheets as M
import settings_io

LOOK = dict(ON="D9EAD3", LEAD="C9DAF8", LINE="D9D2E9", OFF="FFF2CC", SWITCH="F4CCCC", head="A2C4C9",
            **{"ON-OFF": "D9D2E9", "OFF-ON": "D9D2E9", "ON-OFF-ON": "D9D2E9", "OFF-ON-OFF": "D9D2E9"})
NOTE_COLS = ["from", "to", "ch", "kind", "note"]          # the Show notes tab
KNOWN = ["ql", "act", "scene", "page", "cue", "sq", "pq", "lq", "band", "shared", "notes"]
WIDTH = dict(ql=6, act=5, scene=28, page=6, cue=30, sq=24, pq=24, lq=24, band=24, shared=8, notes=30)
CH = re.compile(r"ch\s*(\d+)(?:\s*\(\s*mic\s*(\d+)\s*\))?$", re.I)
KEEP_BACKUPS = 30
QL_SLOTS = 300                   # scene memories on a QL5
LOCK = threading.Lock()          # make_sheets keeps settings in module globals


def text(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip("\n") if isinstance(v, str) else str(v)


def column(head):
    h = head.strip()
    m = CH.match(h)
    if m:
        ch = int(m.group(1))
        return dict(head=h, kind="ch", ch=ch, mic=int(m.group(2)) if m.group(2) else ch)
    k = h.lower()
    return dict(head=h, kind=k if k in KNOWN else "text")


def find_plot(folder):
    hits = [h for h in glob.glob(os.path.join(folder, "* - PLOT INPUT.xlsx")) if not os.path.basename(h).startswith("~$")]
    return max(hits, key=os.path.getmtime) if hits else None


def excel_has(path):
    d, n = os.path.split(path)
    return any(os.path.exists(os.path.join(d, p + n[k:])) for p, k in (("~$", 0), ("~$", 1), ("~$", 2)))


def read(path):
    wb = openpyxl.load_workbook(path)
    ws = wb["Plot"] if "Plot" in wb.sheetnames else wb.active
    width = ws.max_column
    head = [text(ws.cell(1, c).value) for c in range(1, width + 1)]
    while head and not head[-1]:
        head.pop()
    cols = [column(h) for h in head]
    rows = []
    for r in range(2, ws.max_row + 1):
        vals = [text(ws.cell(r, c + 1).value) for c in range(len(cols))]
        if any(v.strip() for v in vals):
            rows.append(vals)
    notes = []
    if "Notes" in wb.sheetnames:
        notes = [text(r[0]) for r in wb["Notes"].iter_rows(min_row=2, values_only=True) if r and text(r[0]).strip()]
    cast = []
    if "Cast" in wb.sheetnames:
        for r in wb["Cast"].iter_rows(min_row=2, values_only=True):
            r = list(r or []) + [None] * 3
            if any(text(x).strip() for x in r[:3]):
                cast.append(dict(actor=text(r[0]), role=text(r[1]), ch=text(r[2])))
    show_notes = []
    if "Show notes" in wb.sheetnames:
        for r in wb["Show notes"].iter_rows(min_row=2, values_only=True):
            r = list(r or []) + [None] * 5
            if text(r[4]).strip():
                show_notes.append(dict(zip(NOTE_COLS, (text(x) for x in r[:5]))))
    return dict(path=path, mtime=os.path.getmtime(path), columns=cols, rows=rows, notes=notes, cast=cast,
                show_notes=show_notes, tabs=wb.sheetnames, excel_open=excel_has(path))


def backup(path):
    folder = os.path.join(os.path.dirname(path), "backups")
    os.makedirs(folder, exist_ok=True)
    stamp = time.strftime("%Y-%m-%d %H%M%S")
    dst = os.path.join(folder, f"{os.path.basename(path)[:-5]} {stamp}.xlsx")
    shutil.copy2(path, dst)
    old = sorted(glob.glob(os.path.join(folder, f"{glob.escape(os.path.basename(path)[:-5])} *.xlsx")))
    for p in old[:-KEEP_BACKUPS]:
        os.remove(p)
    return dst


def cell_value(kind, v):
    v = v.replace("\r\n", "\n").strip()
    if not v:
        return None
    if kind in ("act", "ql") and re.fullmatch(r"\d+", v):
        return int(v)
    return v


def write(path, data, expect_mtime=None):
    """save the app's grid back into the PLOT INPUT. Returns the backup path (or None for a new file)."""
    if os.path.exists(path):
        if excel_has(path):
            raise ValueError("Excel has this PLOT INPUT open. Close it in Excel first (Excel would save over the app's changes).")
        if expect_mtime is not None and abs(os.path.getmtime(path) - float(expect_mtime)) > 0.001:
            raise ValueError("The PLOT INPUT changed outside the app (in Excel?) since you opened it. "
                             "Reload it in the app, then make your changes again.")
        wb = openpyxl.load_workbook(path)
        bak = backup(path)
    else:
        wb, bak = openpyxl.Workbook(), None
        wb.active.title = "Plot"
    look = dict(LOOK)                       # the show's own cell colors (show_settings.py PLOT_COLORS)
    try:
        pc = settings_io.run_file(os.path.join(os.path.dirname(path), "show_settings.py")).get("PLOT_COLORS") or {}
        look.update(pc)
        look.update({k: pc["LINE"] for k in ("ON-OFF", "OFF-ON", "ON-OFF-ON", "OFF-ON-OFF") if "LINE" in pc})
    except (ValueError, OSError):
        pass
    cols = [column(c["head"]) for c in data["columns"]]
    heads = [c["head"] for c in cols]
    if not any(c["kind"] == "scene" for c in cols):
        raise ValueError("the plot needs a 'scene' column")
    if len(set(h.lower() for h in heads)) != len(heads):
        raise ValueError("two columns have the same name")

    # --- Plot tab: rewritten in place (same position among the tabs)
    old = wb["Plot"] if "Plot" in wb.sheetnames else wb.active
    idx = wb.sheetnames.index(old.title)
    freeze = old.freeze_panes or "C2"
    wb.remove(old)
    ws = wb.create_sheet("Plot", idx)
    ws.append(heads)
    for c in range(1, len(heads) + 1):
        h = ws.cell(1, c)
        h.font = Font(bold=True)
        h.fill = PatternFill("solid", fgColor=LOOK["head"])
    wrap = Alignment(wrap_text=True, vertical="top")
    for vals in data["rows"]:
        vals = (list(vals) + [""] * len(cols))[:len(cols)]
        if not any(str(v).strip() for v in vals):
            continue
        ws.append([cell_value(c["kind"], str(v)) for c, v in zip(cols, vals)])
        r = ws.max_row
        for k, c in enumerate(cols):
            cell = ws.cell(r, k + 1)
            cell.alignment = wrap
            if c["kind"] == "ch":
                st = str(vals[k]).strip().split(" ", 1)[0].upper()
                if st in look:
                    cell.fill = PatternFill("solid", fgColor=look[st])
    for k, c in enumerate(cols):
        ws.column_dimensions[get_column_letter(k + 1)].width = WIDTH.get(c["kind"], 16)
    ws.freeze_panes = freeze

    # --- Notes tab
    title = "General notes (not tied to one scene)."
    if "Notes" in wb.sheetnames:
        n = wb["Notes"]
        title = text(n.cell(1, 1).value) or title
        n.delete_rows(1, n.max_row)
    else:
        n = wb.create_sheet("Notes", idx + 1)
        n.column_dimensions["A"].width = 140
    n.append([title])
    n.cell(1, 1).font = Font(bold=True)
    for t in data.get("notes", []):
        if str(t).strip():
            n.append([str(t).strip()])

    # --- Cast tab (only the app uses it: name lists and who starts on which channel)
    cast = [c for c in data.get("cast", []) if any(str(c.get(k, "")).strip() for k in ("actor", "role", "ch"))]
    if cast or "Cast" in wb.sheetnames:
        if "Cast" in wb.sheetnames:
            c_ws = wb["Cast"]
            c_ws.delete_rows(1, c_ws.max_row)
        else:
            c_ws = wb.create_sheet("Cast", wb.sheetnames.index("Notes") + 1)
            for col, w in zip("ABC", (24, 24, 10)):
                c_ws.column_dimensions[col].width = w
        c_ws.append(["actor", "role", "ch"])
        for c in range(1, 4):
            c_ws.cell(1, c).font = Font(bold=True)
        for c in cast:
            ch = str(c.get("ch", "")).strip()
            c_ws.append([str(c.get("actor", "")).strip() or None, str(c.get("role", "")).strip() or None,
                         int(ch) if ch.isdigit() else (ch or None)])

    # --- Show notes tab: things to remember / fix while running (make_sheets.py puts them on the run sheets)
    sn = [n for n in data.get("show_notes", []) if str(n.get("note", "")).strip()]
    if sn or "Show notes" in wb.sheetnames:
        if "Show notes" in wb.sheetnames:
            s_ws = wb["Show notes"]
            s_ws.delete_rows(1, s_ws.max_row)
        else:
            s_ws = wb.create_sheet("Show notes", wb.sheetnames.index("Notes") + 1)
            for col, w in zip("ABCDE", (8, 8, 6, 10, 100)):
                s_ws.column_dimensions[col].width = w
        s_ws.append(NOTE_COLS)
        for c in range(1, 6):
            s_ws.cell(1, c).font = Font(bold=True)
        num = lambda v: int(v) if str(v).strip().isdigit() else (str(v).strip() or None)
        for n in sn:
            s_ws.append([num(n.get("from", "")), num(n.get("to", "")), num(n.get("ch", "")),
                         str(n.get("kind", "") or "remind").strip(), str(n["note"]).strip()])
            s_ws.cell(s_ws.max_row, 5).alignment = Alignment(wrap_text=True, vertical="top")

    for w in wb.worksheets:              # Excel "repairs" files with empty text cells
        for row in w.iter_rows():
            for c in row:
                if isinstance(c.value, str) and not c.value.strip():
                    c.value = None
    tmp = path + ".saving.xlsx"
    wb.save(tmp)
    M.fix_rich_text(tmp)
    os.replace(tmp, path)
    return bak


# ------------------------------------------------------------------ dashboard
def use_settings(settings_path):
    vals = settings_io.run_file(settings_path)
    for k, v in vals.items():
        setattr(M, k, v)
    return vals


def analyze(folder):
    """everything the dashboard shows about one show, worked out the same way make_sheets.py does"""
    plot = find_plot(folder)
    if not plot:
        return dict(ok=False, error="no PLOT INPUT yet")
    with LOCK:
        try:
            st = use_settings(os.path.join(folder, "show_settings.py"))
        except ValueError as e:
            return dict(ok=False, error=f"show_settings.py has a problem: {e}")
        try:
            rows, board, mic_no, general = M.read_input(plot)
            show_notes = M.read_show_notes(plot)
        except SystemExit as e:
            return dict(ok=False, error=str(e))
        except Exception as e:
            return dict(ok=False, error=f"couldn't read the PLOT INPUT: {type(e).__name__}: {e}")
        scenes = M.resolve(copy.deepcopy(rows), board)
    problems, questions, people = [], [], {}
    titles = {}
    for x in scenes:
        titles.setdefault(x["board_title"], []).append(x["scene"])
    for t, ns in titles.items():
        if len(ns) > 1:
            problems.append(dict(level="info", text=f"Board title '{t}' is used by scenes {', '.join(map(str, ns))}"))
    out_scenes, switches, cues = [], [], []
    for x in scenes:
        cells = []
        for i, (stt, who, role, frm) in enumerate(x["cells"]):
            cells.append([stt, who or "", role or "", frm or ""])
            if who and stt != "SWITCH":
                p = people.setdefault(who, dict(name=who, roles=[], chans=[], scenes=0, leads=0, lines=0))
                if role and role not in p["roles"]:
                    p["roles"].append(role)
                if board[i] not in p["chans"]:
                    p["chans"].append(board[i])
                if stt in M.ON_STATES:
                    p["scenes"] += 1
                p["leads"] += stt == "LEAD"
                p["lines"] += stt == "LINE"
            if stt == "SWITCH":
                switches.append(dict(scene=x["scene"], title=x["title"], ch=board[i], frm=frm or "?", to=who or "?"))
                if not frm or not who:
                    problems.append(dict(level="warn", scene=x["scene"], ch=board[i],
                                         text=f"Scene {x['scene']} ch{board[i]}: switch from/to unknown ({frm or '?'} → {who or '?'})"))
        for t in x["cue"] + x["extra_cues"]:
            cues.append(dict(scene=x["scene"], type=M.cue_type(t) or "", text=t))
        flags = []
        for i, notes in x["mic"].items():
            for k, t in notes:
                if k == "question":
                    questions.append(dict(scene=x["scene"], ch=board[i], text=t))
                if k == "later":
                    flags.append(dict(ch=board[i], text=t))
        for t in x["scene_notes"]:
            if "?" in t:
                questions.append(dict(scene=x["scene"], ch=None, text=t))
        out_scenes.append(dict(n=x["scene"], act=x["act"], title=x["title"], shown=x["shown"],
                               board_title=x["board_title"], cut=len(x["board_full"]) > 16,
                               page=x["page"], cue=x["cue"], extra=x["extra_cues"], shared=x["shared"],
                               cells=cells, mic={str(k): v for k, v in x["mic"].items()}, notes=x["scene_notes"],
                               early=flags))
    for p in people.values():
        if len(p["name"]) > 8:
            problems.append(dict(level="info", text=f"'{p['name']}' is cut to '{p['name'][:8]}' on the board (8 characters)"))
        p["chans"].sort()
    if not scenes:
        problems.append(dict(level="warn", text="The plot has no scenes yet"))
    elif scenes[-1]["scene"] > QL_SLOTS:
        problems.append(dict(level="warn", text=f"The scenes run to QL {scenes[-1]['scene']}, but the QL has {QL_SLOTS} scene slots. "
                                                f"Lower the first scene number in Settings (at most {QL_SLOTS - len(scenes) + 1})."))
    status = file_status(folder, plot)
    return dict(ok=True, plot=os.path.basename(plot), board=board, mic_numbers={str(k): v for k, v in mic_no.items()},
                scenes=out_scenes, switches=switches, cues=cues, questions=questions, general=general,
                show_notes=show_notes, note_kinds=M.NOTE_KINDS,
                people=sorted(people.values(), key=lambda p: (p["chans"][:1], p["name"])),
                problems=problems, settings=dict(first=st["FIRST_SCENE"], output=st["OUTPUT_NAME"],
                                                 template=st["TEMPLATE_FILE"], receivers=bool(st["RECEIVERS"]),
                                                 key=[list(r) for r in st["BOARD_KEY"]],
                                                 cue_types=[list(r) for r in st["CUE_TYPES"]],
                                                 qlab=sorted(st["QLAB_CUES"]),
                                                 colors=dict(st.get("PLOT_COLORS") or {}), text=dict(st.get("TEXT_COLOR") or {})),
                files=status)


def file_status(folder, plot=None):
    plot = plot or find_plot(folder)
    settings = os.path.join(folder, "show_settings.py")
    vals = {}
    try:
        vals = settings_io.run_file(settings)
    except ValueError:
        pass
    name = vals.get("OUTPUT_NAME", "Mic Plot")
    show = os.path.join(folder, f"{name} - SHOW.xlsx")
    script = os.path.join(folder, f"{name} - SCRIPT INPUT.xlsx")
    mt = lambda p: os.path.getmtime(p) if p and os.path.exists(p) else None
    newest_input = max([t for t in (mt(plot), mt(settings)) if t] or [0])
    clfs = sorted(glob.glob(os.path.join(folder, "output", "*.CLF")) + glob.glob(os.path.join(folder, "output", "*.clf")),
                  key=os.path.getmtime, reverse=True)
    sheets_t = mt(script)
    return dict(plot=mt(plot), settings=mt(settings), show=mt(show), script=sheets_t,
                show_name=os.path.basename(show), script_name=os.path.basename(script),
                sheets_stale=bool(sheets_t and newest_input > sheets_t + 0.5) or not sheets_t,
                scenes=mt(clfs[0]) if clfs else None, scenes_name=os.path.basename(clfs[0]) if clfs else None,
                scenes_stale=bool(clfs) and bool(sheets_t) and sheets_t > mt(clfs[0]) + 0.5 or not clfs)
