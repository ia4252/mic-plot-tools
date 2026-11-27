#!/usr/bin/env python3
"""
make_sheets.py - turn a show's PLOT INPUT sheet into
  1. "<OUTPUT_NAME> - SHOW.xlsx"          the sheet to run the show from
  2. "<OUTPUT_NAME> - SCRIPT INPUT.xlsx"  the sheet mic_plot_to_clf.py reads (board mapping and settings)

    python3 make_sheets.py "shows/My Show/My Show - PLOT INPUT.xlsx"
    python3 make_sheets.py "shows/My Show/My Show - PLOT INPUT.xlsx" --settings other_settings.py --out-dir somewhere

Both are written next to the PLOT INPUT unless --out-dir is given. Settings come from default_settings.py,
changed by the show's show_settings.py (next to the PLOT INPUT, or --settings FILE).
Notes and tabs you add to the SHOW sheet are kept when it's made again (--keep-from FILE, --no-keep).

Docs: README.md (start here), docs/PLOT_INPUT.md (the input sheet), docs/SETTINGS.md (every setting),
docs/SHOW_SHEET.md (what each tab shows).
"""
import argparse, os, re, sys, warnings
from copy import copy
import openpyxl
from openpyxl.styles import PatternFill, Font, Alignment, Border, Side
from openpyxl.comments import Comment
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from openpyxl.utils import get_column_letter

# ------------------------------------------------------------------ settings
# Every setting and its default is in default_settings.py. A show changes only what it needs in its own
# show_settings.py (next to its PLOT INPUT sheet, or --settings FILE). See docs/SETTINGS.md.
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import default_settings as _defaults
from default_settings import *
SETTING_NAMES = [k for k in vars(_defaults) if k.isupper()]


def load_settings(path):
    """run a show_settings.py with the defaults already set (so it can change part of one, e.g.
    LAYOUT["grid"]["zoom"] = 100), then use everything it ends up with"""
    import copy as _copy
    env = {k: _copy.deepcopy(getattr(_defaults, k)) for k in SETTING_NAMES}
    with open(path, encoding="utf-8") as f:
        exec(compile(f.read(), path, "exec"), env)
    unknown = sorted(k for k in env if k.isupper() and k not in SETTING_NAMES)
    if unknown:
        sys.exit(f"{path}: unknown setting(s) {', '.join(unknown)} - typo? (all settings: default_settings.py)")
    globals().update({k: env[k] for k in SETTING_NAMES})
    STYLE.update({k: v for k, v in PLOT_COLORS.items() if k in STYLE})       # the show's own cell colors
    STYLE.update({k: PLOT_COLORS.get("LINE", STYLE["LINE"]) for k in MID})


def fit_zoom(ws, zoom, ncols):
    """the tab's zoom, made smaller if its first ncols columns wouldn't fit SCREEN_WIDTH"""
    total = sum(ws.column_dimensions[get_column_letter(c)].width or 8.43 for c in range(1, ncols + 1)) * 7
    ws.sheet_view.zoomScale = max(40, min(zoom, int(SCREEN_WIDTH * 100 / total))) if total else zoom

warnings.filterwarnings("ignore")
# mic changes during the scene: symbol in the sheets, and what happens (the mic is as the first word at the GO)
MID = {"ON-OFF": "↘", "OFF-ON": "↗", "ON-OFF-ON": "↕", "OFF-ON-OFF": "↕"}
MID_SAYS = {"ON-OFF": "on at the GO, goes OFF during the scene", "OFF-ON": "off at the GO, goes ON during the scene",
            "ON-OFF-ON": "on at the GO, goes off and on again (or more)", "OFF-ON-OFF": "off at the GO, goes on and off again (or more)"}
STATES = ("ON", "LEAD", "LINE", "OFF", "SWITCH", "OUT") + tuple(MID)
ON_STATES = ("ON", "LEAD", "LINE", "ON-OFF", "ON-OFF-ON")      # mic on when the scene is recalled
KINDS = {"solo": "solo", "line": "line", "early shows": "later", "question": "question", "q": "question", "note": "note",
         "when": "when", "page": "page", "pg": "page"}
NOTE_KINDS = {"board": "BOARD", "mic": "MIC", "fix": "FIX LATER", "remind": "REMEMBER", "cue": "CUE"}   # show notes
STYLE = dict(ON="D9EAD3", OFF="FFF2CC", SWITCH="F4CCCC", LINE="D9D2E9", LEAD="C9DAF8", OUT="FFFFFF",
             **{k: "D9D2E9" for k in MID},
             head="A2C4C9", act="76A5AF", title="D0E0E3", band="F3F3F3")
fill = lambda h: PatternFill("solid", fgColor=h)
thin = Side(style="thin", color="BBBBBB")
box = Border(left=thin, right=thin, top=thin, bottom=thin)
purple = Side(style="thick", color="7030A0")
wrap = Alignment(wrap_text=True, vertical="top")
center = Alignment(horizontal="center", vertical="center", wrap_text=True)
bold = Font(bold=True)


def rich(parts, size=None):
    """[(text, color, bold)] -> one cell with colored pieces (None if empty: Excel rejects empty text cells)"""
    parts = [p for p in parts if p[0]]
    if not parts:
        return None
    return CellRichText([TextBlock(InlineFont(color="FF" + c if c else None, b=b or None, sz=size), t)
                         if (c or b or size) else t for t, c, b in parts])


def cue_parts(cues):
    """one cue per line, colored by its type (SQ12: ..., LQ 4: ...)"""
    out = []
    for t in cues:
        col = next((c for k, _, c in CUE_TYPES if k == cue_type(t)), None)
        out += [("\n" if out else "", None, False), (t.replace(" | ", ": "), col, bool(col))]   # "SQ1: Click (1.41) | taken on" -> "...: taken on"
    return out


def merge_qlab(go, extra):
    """MERGE_QLAB_CUES: the GO cue gets "+ SQ×2, PQ" instead of the QLab cues on their own lines"""
    if not go:
        return go + extra
    counts = {}
    for t in extra:
        if cue_type(t) in QLAB_CUES:
            counts[cue_type(t)] = counts.get(cue_type(t), 0) + 1
    tag = ", ".join(f"{q}×{k}" if k > 1 else q for q, k in counts.items())
    first = [f"{go[0]}  (+ {tag})"] if tag else go[:1]
    return first + go[1:] + [t for t in extra if cue_type(t) not in QLAB_CUES]


def cue_type(t):
    m = re.match(r"(%s)(?=\d|\s|:|$)" % "|".join(k for k, _, _ in CUE_TYPES), t.strip(), re.I)
    return m.group(1).upper() if m else None


def typed_columns(row, get):
    """cues from the sq / pq / ... columns, each with its type in front"""
    out = []
    for k, _, _ in CUE_TYPES:
        for t in lines(get(row, k.lower())):
            out.append(t if cue_type(t) == k else f"{k}: {t}")
    return out


def shorten(t):
    for a, b in TITLE_SHORTEN:
        t = re.sub(a, b, t)
    return t


def short_title(t):
    return shorten(t)[:16]


def text(v):
    return str(v).strip() if v is not None else ""


def lines(v):
    return [t.strip() for t in text(v).split("\n") if t.strip()]


def parse_cell(v, where):
    """'LEAD Ana (Queen) | solo: ...' -> (state, name, role, [(kind, text)])"""
    main, *parts = [p.strip() for p in text(v).split("|")]
    word, _, rest = main.partition(" ")
    st = word.upper() or "OUT"
    if "-" in st:          # mic changes during the scene: ON-OFF, OFF-ON, ON-OFF-ON ...
        steps = st.split("-")
        if len(steps) < 2 or any(s not in ("ON", "OFF") for s in steps) or any(a == b for a, b in zip(steps, steps[1:])):
            sys.exit(f"{where}: '{word}' isn't a state (mid-scene changes alternate: ON-OFF, OFF-ON, ON-OFF-ON ...)")
        st = "-".join(steps) if len(steps) == 2 else ("ON-OFF-ON" if steps[0] == "ON" else "OFF-ON-OFF")
    if st not in STATES:
        sys.exit(f"{where}: '{word}' isn't a state (use ON, LEAD, LINE, OFF, SWITCH, OUT, ON-OFF, OFF-ON, ON-OFF-ON, "
                 f"OFF-ON-OFF or leave blank)")
    rest = rest.strip()
    m = re.match(r"(.*?)\s*\((.*)\)\s*$", rest)
    name, role = (m.group(1).strip(), m.group(2).strip()) if m else (rest, "")
    notes = []
    for p in parts:
        k, sep, t = p.partition(":")
        if sep and k.strip().lower() in KINDS:
            kind, t = KINDS[k.strip().lower()], t.strip()
        else:
            kind, t = "note", p
        if kind == "note" and "?" in t:
            kind = "question"
        notes.append((kind, t))
    return st, name or None, role or None, notes


def read_input(path):
    wb = openpyxl.load_workbook(path, data_only=True)
    ws = wb["Plot"] if "Plot" in wb.sheetnames else wb.active
    head = [text(h) for h in next(ws.iter_rows(max_row=1, values_only=True))]
    col = {h.lower(): i for i, h in enumerate(head)}
    for need in ("scene",):
        if need not in col:
            sys.exit(f"{path}: the Plot tab needs a '{need}' column")
    chans, mic_number = [], {}
    for i, h in enumerate(head):
        m = re.match(r"ch\s*(\d+)(?:\s*\(\s*mic\s*(\d+)\s*\))?", h, re.I)
        if m:
            chans.append((i, int(m.group(1))))
            if m.group(2) and int(m.group(2)) != int(m.group(1)):
                mic_number[int(m.group(1))] = int(m.group(2))
    get = lambda row, k: row[col[k]] if k in col and col[k] < len(row) else None
    rows, prev_act = [], None
    for r, row in enumerate(ws.iter_rows(min_row=2, values_only=True), 2):
        title = text(get(row, "scene"))
        if not title:
            continue
        act = text(get(row, "act")) or prev_act or "1"
        act = int(float(act)) if re.match(r"^\d+(\.0)?$", act) else act
        if act != prev_act:
            rows.append(dict(act=act, divider=True))
            prev_act = act
        cells, mic = [], {}
        for k, (i, ch) in enumerate(chans):
            st, name, role, notes = parse_cell(row[i] if i < len(row) else None, f"row {r}, ch{ch}")
            cells.append((st, name, role))
            if notes:
                mic[k] = notes
        notes = lines(get(row, "notes"))
        rows.append(dict(act=act, title=title, divider=False, cells=cells, mic=mic, cue=lines(get(row, "cue")),
                         extra_cues=typed_columns(row, get), page=text(get(row, "page")).removesuffix(".0"),
                         scene_notes=notes, shared=text(get(row, "shared")).upper().startswith("Y"),
                         ql=text(get(row, "ql")), row=r))
    general = []
    if "Notes" in wb.sheetnames:
        general = [text(r[0]) for r in wb["Notes"].iter_rows(min_row=2, values_only=True) if r and text(r[0])]
    return rows, [ch for _, ch in chans], mic_number, general


def read_show_notes(path):
    """the PLOT INPUT's Show notes tab: things to remember or fix while running, tied to scenes (QL numbers)"""
    wb = openpyxl.load_workbook(path, data_only=True)
    if "Show notes" not in wb.sheetnames:
        return []
    out = []
    for r, row in enumerate(wb["Show notes"].iter_rows(min_row=2, values_only=True), 2):
        row = list(row or []) + [None] * 5
        frm, to, ch, kind, note = (text(v) for v in row[:5])
        if not note:
            continue
        num = lambda v, what: int(float(v)) if re.fullmatch(r"\d+(\.0)?", v) else sys.exit(f"Show notes row {r}: {what} '{v}' isn't a QL number")
        f = num(frm, "from") if frm else None
        out.append(dict(frm=f, to=num(to, "to") if to else f, ch=int(float(ch)) if re.fullmatch(r"\d+(\.0)?", ch) else None,
                        kind=kind.lower() if kind.lower() in NOTE_KINDS else "remind", note=note))
    return out


def note_line(n, here=None):
    """'⚠ MIC ch11 (QL 200–221): ...' for the run sheets"""
    rng = "" if n["frm"] is None or n["to"] == n["frm"] else f" (QL {n['frm']}–{n['to']})"
    return f"⚠ {NOTE_KINDS[n['kind']]}" + (f" ch{n['ch']}" if n["ch"] else "") + rng + ": " + n["note"]


# ------------------------------------------------------------------ keeping your notes in the SHOW sheet
MADE_TAB = "_made"      # hidden tab: what this script wrote, so the next run can tell what you typed yourself


def cell_text(v):
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).replace("\u00a0", " ").strip() if v is not None else ""


def row_key(ws, r):
    """rows are matched by column A (QL number, ACT bar, header); rows without one by their row number"""
    k = cell_text(ws.cell(r, 1).value)
    return k or f"#{r}"


def name_key(ws, r):
    """the row's scene name (first text in columns B-D, symbols in front dropped), so notes follow their scene even
    when the scenes are renumbered"""
    for c in range(2, 5):
        t = re.sub(r"^[^\w(]+", "", cell_text(ws.cell(r, c).value))
        if t and not t.isdigit():
            return t
    return None


def snapshot(wb):
    return {(ws.title, c.coordinate): cell_text(c.value) for ws in wb.worksheets for row in ws.iter_rows() for c in row
            if c.value is not None}


def save_made(wb, made):
    ws = wb.create_sheet(MADE_TAB)
    ws.sheet_state = "hidden"
    for (tab, coord), t in made.items():
        ws.append([tab, coord, t])


RPR_ORDER = ["b", "i", "strike", "condense", "extend", "outline", "shadow", "u", "vertAlign", "sz", "color",
             "rFont", "family", "charset", "scheme"]


def fix_rich_text(path):
    """Excel 'repairs' (strips) colored text that openpyxl stores inside the cell (inline strings). Excel keeps all text
    in one shared list (sharedStrings.xml), so move every text cell there, with each run's formatting in Excel's order."""
    import zipfile
    def order(m):
        tags = dict(zip(re.findall(r"<(\w+)[^>]*/>", m.group(1)), re.findall(r"<\w+[^>]*/>", m.group(1))))
        tags.setdefault("rFont", '<rFont val="Calibri" />')
        tags.setdefault("family", '<family val="2" />')
        return "<rPr>" + "".join(tags[k] for k in RPR_ORDER if k in tags) + "</rPr>"
    with zipfile.ZipFile(path) as z:
        files = [(i, z.read(i.filename)) for i in z.infolist()]
    # empty cells marked as text (<c ... t="inlineStr" />) also make Excel "repair" the file: drop the mark
    empty = lambda d: re.sub(r'(<c [^>]*?) t="inlineStr"\s*/>', r"\1 />", d.decode()).encode()
    files = [(i, empty(d) if i.filename.startswith("xl/worksheets/sheet") else d) for i, d in files]
    if any(i.filename == "xl/sharedStrings.xml" for i, _ in files):
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as out:   # openpyxl already used shared strings
            for info, data in files:
                out.writestr(info, data)
        return
    strings, index = [], {}
    def share(m):
        body = re.sub(r"<rPr>(.*?)</rPr>", order, m.group(2))
        body = re.sub(r"<t>", '<t xml:space="preserve">', body)
        if body not in index:
            index[body] = len(strings)
            strings.append(body)
        return f'{m.group(1)} t="s"><v>{index[body]}</v></c>'
    out_files = []
    for info, data in files:
        if info.filename.startswith("xl/worksheets/sheet"):
            data = re.sub(r'(<c [^>]*?) t="inlineStr"><is>(.*?)</is></c>', share, data.decode(), flags=re.S).encode()
        out_files.append((info, data))
    sst = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
           f'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="{len(strings)}" '
           f'uniqueCount="{len(strings)}">' + "".join(f"<si>{b}</si>" for b in strings) + "</sst>").encode()
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as out:
        for info, data in out_files:
            if info.filename == "[Content_Types].xml":
                data = data.decode().replace("</Types>", '<Override PartName="/xl/sharedStrings.xml" ContentType='
                    '"application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml" /></Types>').encode()
            elif info.filename == "xl/_rels/workbook.xml.rels":
                data = data.decode().replace("</Relationships>", '<Relationship Type="http://schemas.openxmlformats.org/'
                    'officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml" Id="rIdSST" /></Relationships>').encode()
            out.writestr(info, data)
        out.writestr("xl/sharedStrings.xml", sst)


def clean(wb):
    """Excel says a file is broken if a text cell is empty, so blank text becomes an empty cell"""
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if isinstance(c.value, str) and not c.value.strip():
                    c.value = None


def carry_over(path, show):
    """Keep what you added to the last SHOW sheet: tabs you made, and columns you added (matched to the same scene).
    Edits typed into the script's own columns are listed, not kept: put those in the PLOT INPUT."""
    from copy import copy
    try:
        old = openpyxl.load_workbook(path)
    except Exception as e:
        print(f"couldn't read {path} to keep your notes ({e}); nothing kept")
        return
    made = {}
    if MADE_TAB in old.sheetnames:
        made = {(t, c): cell_text(v) for t, c, v in old[MADE_TAB].iter_rows(values_only=True) if t}
    kept, lost = [], []
    for ows in old.worksheets:
        if ows.title == MADE_TAB:
            continue
        if ows.title not in show.sheetnames:
            if made and not any(t == ows.title for t, _ in made):
                pass
            elif made:
                continue             # a tab this script used to make: gone on purpose
            nws = show.create_sheet(ows.title)
            for row in ows.iter_rows():
                for c in row:
                    if c.value is not None:
                        n = nws.cell(c.row, c.column, c.value)
                        n.font, n.fill, n.alignment, n.border = copy(c.font), copy(c.fill), copy(c.alignment), copy(c.border)
            for k, d in ows.column_dimensions.items():
                nws.column_dimensions[k].width = d.width
            kept.append(f"tab '{ows.title}'")
            continue
        nws = show[ows.title]
        ours = {cell_text(c.value) for c in nws[1]}
        rows_new, names_new = {}, {}
        for r in range(1, nws.max_row + 1):
            rows_new.setdefault(row_key(nws, r), r)
            names_new.setdefault(name_key(nws, r), []).append(r)
        names_new = {k: v[0] for k, v in names_new.items() if k and len(v) == 1}
        extra = [c for c in range(1, ows.max_column + 1)
                 if cell_text(ows.cell(1, c).value) not in ours
                 and any(ows.cell(r, c).value is not None and (ows.title, ows.cell(r, c).coordinate) not in made
                         for r in range(1, ows.max_row + 1))]
        for k, c in enumerate(extra):
            dest = nws.max_column + 1 if k == 0 else dest + 1
            letter = get_column_letter(dest)
            nws.column_dimensions[letter].width = ows.column_dimensions[get_column_letter(c)].width or 30
            for r in range(1, ows.max_row + 1):
                oc = ows.cell(r, c)
                if oc.value is None:
                    continue
                nr = names_new.get(name_key(ows, r)) or rows_new.get(row_key(ows, r))
                if nr is None:
                    nr = nws.max_row + 1
                    lost.append(f"{ows.title} {oc.coordinate}: its row is gone, put at the bottom")
                n = nws.cell(nr, dest, oc.value)
                n.alignment = Alignment(wrap_text=True, vertical="top")
                n.font = copy(oc.font)
            kept.append(f"{ows.title}: column {get_column_letter(c)} -> {letter}")
        if not made:
            continue
        for row in ows.iter_rows():
            for c in row:
                if c.column in extra:
                    continue
                was = made.get((ows.title, c.coordinate), "")
                now = cell_text(c.value)
                if now and now != was:
                    lost.append(f"{ows.title} {c.coordinate}: you typed {now!r} - not kept, put it in the PLOT INPUT")
    print(f"kept from {path}: " + (", ".join(kept) if kept else "nothing to keep"))
    for t in lost:
        print("  " + t)


def resolve(rows, board):
    """fill in who holds each mic pack (for a switch: from / to, "SWITCH A > B" or worked out), the QL
    scene number, cue types and the sheet / board titles. Returns the scene rows (no act dividers)."""
    scenes = [x for x in rows if not x["divider"]]
    for i in range(len(board)):
        owner = None
        for k, x in enumerate(scenes):
            st, a_, ro = x["cells"][i]
            if st == "SWITCH":
                frm, _, to = (a_ or "").partition(">")
                frm, to = frm.strip(), to.strip()
                if not to or to == "?":
                    to = next((y["cells"][i][1] for y in scenes[k + 1:]
                               if y["cells"][i][0] != "SWITCH" and y["cells"][i][1]), None)
                role = next((y["cells"][i][2] for y in scenes[k + 1:]
                             if y["cells"][i][0] != "SWITCH" and y["cells"][i][1] == to), None)
                x["cells"][i] = ("SWITCH", to, role, (frm if frm and frm != "?" else owner))
            else:
                if a_:
                    owner = a_
                x["cells"][i] = (st, owner, ro, None)
    prev = None
    for x in scenes:
        # the QL scene number: the ql column if filled in (so a cut scene leaves a gap instead of renumbering
        # every scene after it), else one more than the scene before; the first scene is FIRST_SCENE
        q = x.get("ql", "")
        if q:
            if not re.fullmatch(r"\d+(\.0)?", q):
                sys.exit(f"row {x.get('row')}: ql '{q}' isn't a whole number")
            num = int(float(q))
            if prev is not None and num <= prev:
                sys.exit(f"row {x.get('row')}: ql {num} ('{x['title']}') has to be after QL {prev}, the scene before it")
        else:
            num = FIRST_SCENE if prev is None else prev + 1
        x["scene"] = prev = num
        x["types"] = {cue_type(t) for t in x["cue"] + x["extra_cues"]} - {None}
        has = lambda w: (w in x["types"] or (w == "shared" and x["shared"])
                         or (w == "switch" and any(c[0] == "SWITCH" for c in x["cells"]))
                         or (w == "early" and any(k == "later" for v in x["mic"].values() for k, _ in v)))
        marks = [(sym, bsym) for w, sym, bsym, _ in TITLE_MARKS if has(w)]
        x["shown"] = "".join(sym for sym, _ in marks) + (" " if marks else "") + x["title"]
        board_marks = "".join(dict.fromkeys(b_ for _, b_ in marks))
        x["board_full"] = board_marks + shorten(x["title"])          # before the 16-character cut
        x["board_title"] = (board_marks + short_title(x["title"]))[:16]
    return scenes


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("plot_input")
    ap.add_argument("--out-dir")
    ap.add_argument("--name", help="start of the output file names (default: OUTPUT_NAME setting)")
    ap.add_argument("--settings", help="show settings file (default: show_settings.py next to the PLOT INPUT, if there)")
    ap.add_argument("--keep-from", help="SHOW sheet to keep your own notes from (default: the SHOW sheet being replaced)")
    ap.add_argument("--no-keep", action="store_true", help="don't keep anything from the old SHOW sheet")
    a = ap.parse_args()
    out_dir = a.out_dir or os.path.dirname(os.path.abspath(a.plot_input))
    settings = a.settings or os.path.join(os.path.dirname(os.path.abspath(a.plot_input)), "show_settings.py")
    if os.path.exists(settings):
        load_settings(settings)
        print(f"settings: {settings}")
    elif a.settings:
        sys.exit(f"no settings file {a.settings}")
    else:
        print("settings: defaults only (no show_settings.py next to the PLOT INPUT)")
    name = a.name or OUTPUT_NAME

    rows, board, MIC_NUMBER, general = read_input(a.plot_input)
    show_notes = read_show_notes(a.plot_input)

    scenes = resolve(rows, board)

    label = lambda b: f"Ch {b}" + (f"\n(Mic {MIC_NUMBER[b]})" if b in MIC_NUMBER else "")
    who = lambda x, i: f"Ch{board[i]} {x['cells'][i][1] or ''}".strip()
    questions = []

    # --- what happens in each scene (shared by the run sheets)
    T = TEXT_COLOR
    nb = lambda t: t.replace(" ", "\u00a0")       # keep "Ch1 Ana" together when the cell wraps
    mark = lambda st: {"LINE": "★", "LEAD": "▲", **MID}.get(st, "")
    tcol = lambda st: T["LINE"] if st in MID else T.get(st, T["ON"])
    for x in scenes:        # show notes: on the first and last scene of their range
        x["show_notes"] = [n for n in show_notes if n["frm"] is not None and x["scene"] in (n["frm"], n["to"])]

    def inline(items, lead=None):
        """[(text, color)] -> 'Ch1 Ana, Ch3 Cara' with each name in its color"""
        out = [lead] if lead else []
        for k, (t, c) in enumerate(items):
            out += [(", " if k else "", None, False), (nb(t), c, True)]
        return out

    prev_on = set()
    for x in scenes:
        st_of = lambda i: x["cells"][i][0]
        on_now = {i for i in range(len(board)) if st_of(i) in ON_STATES}
        x["on_now"], x["up_i"], x["down_i"] = on_now, sorted(on_now - prev_on), sorted(prev_on - on_now)
        x["sws"] = [f"Ch{board[i]} {f or '?'} → {a_ or '?'}" for i, (st, a_, ro, f) in enumerate(x["cells"]) if st == "SWITCH"]
        leads = [(f"▲ {who(x, i)}", T["LEAD"]) for i in range(len(board)) if st_of(i) == "LEAD"]
        notes = ([SHARED_NOTE] if x["shared"] else []) + list(x["scene_notes"])
        # a "page:" note on a mic cell: the script page of that mic's cue (a mid-scene change, a line, a solo)
        pg = lambda i: "".join(f" (p{t.removeprefix('p').strip()})" for k, t in x["mic"].get(i, []) if k == "page")
        groups = {}          # mics changing together mid-scene (same state, same "when"): one line
        for i in range(len(board)):
            if st_of(i) in MID:
                when = "; ".join(t for k, t in x["mic"].get(i, []) if k == "when")
                groups.setdefault((st_of(i), when or MID_SAYS[st_of(i)], pg(i)), []).append(i)
        for (st_, when, p_), ix in groups.items():
            if len(ix) == 1:
                leads.append((f"{MID[st_]} {who(x, ix[0])}: {when}{p_}", T["LINE"]))
                continue
            names = ", ".join(who(x, i) for i in ix)
            after = sorted((on_now - set(ix)) if st_.startswith("ON") else (on_now | set(ix)))
            if st_.startswith("ON"):
                other = "ALL OFF" if not after else "ALL OFF except " + ", ".join(who(x, i) for i in after)
            else:
                rest = [i for i in range(len(board)) if i not in after]
                other = "ALL ON" if not rest else "ALL ON except " + ", ".join(who(x, i) for i in rest)
            text = {"list": names, "except": other}.get(MID_GROUPS, f"{names} ({other})")
            leads.append((f"{MID[st_]} {when}: {text}{p_}", T["LINE"]))
        for i, items in sorted(x["mic"].items()):
            for k, t in items:
                if k == "page":
                    if st_of(i) not in MID and not any(k2 in ("line", "solo", "when") for k2, _ in items):
                        notes.append(f"{who(x, i)}: page {t}")
                    continue
                if k == "when":
                    if st_of(i) not in MID:
                        notes.append(f"{who(x, i)}: {t}{pg(i)}")
                    continue
                if k == "line":
                    leads.append((f"★ {who(x, i)}: {t}{pg(i)}", T["LINE"]))
                elif k == "solo":
                    leads.append((f"♪ {who(x, i)}: {t}{pg(i)}", T["LEAD"]))
                elif k == "later":
                    notes.append(f"† {who(x, i)}: {t}")
                else:
                    notes.append(f"{who(x, i)}: {t}")
                if k == "question":
                    questions.append(f"Scene {x['scene']} {x['title']}, {who(x, i)}: {t}")
        for t in x["scene_notes"]:
            if "?" in t:
                questions.append(f"Scene {x['scene']} {x['title']}: {t}")
        x["leads"], x["notes"] = leads, notes
        go = [re.sub(r"^Cue( start| is)?\s*:?\s*", "", t) for t in x["cue"]]
        x["cues"] = merge_qlab(go, x["extra_cues"]) if MERGE_QLAB_CUES else go + x["extra_cues"]
        prev_on = on_now

    def changes_cols(x):
        on_now, up_i, down_i = x["on_now"], x["up_i"], x["down_i"]
        off_after = sorted(set(range(len(board))) - on_now)
        st_of = lambda i: x["cells"][i][0]
        if not up_i:
            ups = []
        elif not off_after:
            ups = [("ALL ON", T["ON"], True)]
        elif EXCEPT_LISTS.get("changes") and len(off_after) < len(up_i):
            ups = inline([(who(x, i), T["other"]) for i in off_after], ("ALL ON except ", T["ON"], True))
        else:
            ups = inline([(mark(st_of(i)) + who(x, i), tcol(st_of(i))) for i in up_i])
        if not down_i:
            downs = []
        elif not on_now:
            downs = [("ALL OFF", T["DOWN"], True)]
        elif EXCEPT_LISTS.get("changes") and len(on_now) < len(down_i):
            downs = inline([(mark(st_of(i)) + who(x, i), tcol(st_of(i))) for i in sorted(on_now)],
                           ("ALL OFF except ", T["DOWN"], True))
        else:
            downs = inline([(who(x, i), T["DOWN"]) for i in down_i])
        return [("up", "Mics UP", ups), ("down", "Mics DOWN", downs)]

    def on_now_cols(x):
        st_of = lambda i: x["cells"][i][0]
        on = inline([(("↑" if i in x["up_i"] else "") + mark(st_of(i)) + who(x, i), tcol(st_of(i)))
                     for i in sorted(x["on_now"])])
        if len(x["on_now"]) == len(board):
            on = [("ALL ON", T["ON"], True), (" (↑ " + ", ".join(nb(who(x, i)) for i in x["up_i"]) + ")", T["ON"], False)
                  if x["up_i"] else ("", None, False)]
        off_i = [i for i in range(len(board)) if i in x["down_i"] or (i not in x["on_now"] and st_of(i) in ("OFF", "SWITCH", "OFF-ON", "OFF-ON-OFF"))]
        off = inline([(("↓" if i in x["down_i"] else "") + mark(st_of(i)) + who(x, i), T["DOWN"] if i in x["down_i"] else tcol(st_of(i)) if st_of(i) in MID else T["OFF"])
                      for i in off_i])
        if EXCEPT_LISTS.get("on now"):
            not_on = sorted(set(range(len(board))) - x["on_now"])
            just_up = [(f"  (↑ {len(x['up_i'])} just up)", T["ON"], False)] if x["up_i"] else []
            just_down = [(f"  (↓ {len(x['down_i'])} just down)", T["DOWN"], False)] if x["down_i"] else []
            if not_on and len(not_on) < len(x["on_now"]):
                on = inline([(who(x, i), T["other"]) for i in not_on], ("ALL ON except ", T["ON"], True)) + just_up
            if not x["on_now"] and x["down_i"]:
                off = [("ALL OFF", T["DOWN"], True)] + just_down
            elif x["on_now"] and len(off_i) > len(x["on_now"]):
                off = [("ALL OTHERS OFF", T["DOWN"], True)] + just_down
        return [("on", "Mics ON (↑ just up)", on), ("off", "Mics OFF onstage (↓ just down)", off)]

    def run_sheet(ws, kind):
        lay = LAYOUT[kind]["cols"]
        mids = changes_cols if kind == "changes" else on_now_cols
        keys = ["QL", "Pg", "scene", "cue"] + [k for k, _, _ in mids(scenes[0])] + ["switches", "leads", "notes"]
        hdr = ["QL", "Pg", "Song / Scene", "GO cue"] + [h for _, h, _ in mids(scenes[0])] + ["Mic switches", "Leads, lines & solos", "Notes"]
        size = lambda k: lay[k][1]
        ws.append(hdr)
        for c, k in enumerate(keys, 1):
            h = ws.cell(1, c); h.font = Font(bold=True, size=min(size(k), 11)); h.fill = fill(STYLE["head"])
            h.alignment = center; h.border = box
            ws.column_dimensions[get_column_letter(c)].width = lay[k][0]
        r_out, band = 2, False
        for x in rows:
            if x["divider"]:
                ws.cell(r_out, 1, f"ACT {x['act']}").font = Font(bold=True, color="FFFFFF", size=12)
                for c in range(1, len(hdr) + 1):
                    ws.cell(r_out, c).fill = fill(STYLE["act"])
                r_out += 1
                continue
        
            lead_parts = []
            for k, (t, c) in enumerate(x["leads"]):
                lead_parts += [("\n" if k else "", None, False), (t, c, False)]
            scene_cell = x["shown"]
            if x["show_notes"]:            # the scene name, then each show note in red underneath
                scene_cell = CellRichText([TextBlock(InlineFont(b=True, sz=size("scene")), x["shown"])] +
                                          [TextBlock(InlineFont(b=True, sz=max(8, size("scene") - 4), color="FFC00000"), "\n" + note_line(n))
                                           for n in x["show_notes"]])
            vals = dict(QL=x["scene"], Pg=x["page"] or None, scene=scene_cell,
                        cue=rich(cue_parts(x["cues"]), size("cue")),
                        switches="\n".join(x["sws"]) or None, leads=rich(lead_parts, size("leads")),
                        notes="\n".join(x["notes"]) or None)
            vals.update({k: rich(parts, size(k)) for k, _, parts in mids(x)})
            for c, k in enumerate(keys, 1):
                cell = ws.cell(r_out, c, vals[k])
                cell.alignment = center if k in ("QL", "Pg") else wrap
                cell.border = box
                cell.font = Font(size=size(k), bold=k in ("QL", "scene", "switches"),
                                 color=T["SWITCH"] if k == "switches" else None)
                if band:
                    cell.fill = fill(STYLE["band"])
            if QLAB_CUES & x["types"]:
                ws.cell(r_out, keys.index("cue") + 1).fill = fill(QLAB_FILL)
            band = not band
            r_out += 1
        ws.freeze_panes = "D2"
        fit_zoom(ws, LAYOUT[kind]["zoom"], len(keys))
        ws.page_setup.orientation = "landscape"
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.print_title_rows = "1:1"

    # ================= SHOW workbook =================
    show = openpyxl.Workbook()
    show.remove(show.active)
    for kind in RUN_SHEETS:
        run_sheet(show.create_sheet("Run Sheet" if kind == "changes" else "Run Sheet (on now)"), kind)

    # --- Mic Grid: the colored overview, names only (role and comments on hover)
    sh = show.create_sheet("Mic Grid")
    hdr = ["QL", "Song / Scene"] + [label(b) for b in board]
    sh.append(hdr)
    g = LAYOUT["grid"]["cols"]
    for c in range(1, len(hdr) + 1):
        x = sh.cell(1, c); x.font = Font(bold=True, size=g["ch"][1]); x.fill = fill(STYLE["head"]); x.alignment = center; x.border = box
    r_out = 2
    for x in rows:
        if x["divider"]:
            sh.cell(r_out, 1, f"ACT {x['act']}").font = Font(bold=True, color="FFFFFF")
            for c in range(1, len(hdr) + 1):
                sh.cell(r_out, c).fill = fill(STYLE["act"])
            r_out += 1
            continue
        q = sh.cell(r_out, 1, x["scene"]); q.alignment = center; q.font = Font(bold=True, size=g["QL"][1])
        t = sh.cell(r_out, 2, x["shown"])
        t.font = Font(bold=True, size=g["scene"][1]); t.fill = fill(STYLE["title"]); t.alignment = wrap
        for c in (1, 2):
            sh.cell(r_out, c).border = box
        for i, (st, a_, ro, f) in enumerate(x["cells"]):
            txt = None if st == "OUT" else (f"→ {a_ or '?'}" if st == "SWITCH" else mark(st) + (a_ or ""))
            cell = sh.cell(r_out, 3 + i, txt)
            cell.fill = fill(STYLE[st]); cell.alignment = center; cell.border = box
            cell.font = Font(size=g["ch"][1], bold=st == "LEAD")
            items = x["mic"].get(i, [])
            if any(k == "later" for k, _ in items):
                cell.border = Border(left=purple, right=purple, top=purple, bottom=purple)
                cell.value = "† " + (cell.value or "")
            if any(k == "solo" for k, _ in items):
                cell.value = (cell.value or "") + " ♪"
            mic_notes = [n for n in show_notes if n["ch"] == board[i] and n["frm"] is not None and n["frm"] <= x["scene"] <= n["to"]]
            if mic_notes:          # a show note about this mic: red border, and the note on hover
                red = Side(style="thick", color="C00000")
                cell.border = Border(left=red, right=red, top=red, bottom=red)
                cell.value = (cell.value or "") + " ⚠"
            tip = ([f"{a_} ({ro})"] if st != "SWITCH" and ro else []) + \
                  ([f"MIC SWITCH: {f} → {a_}"] if st == "SWITCH" else []) + \
                  ([MID_SAYS[st]] if st in MID else []) + [t_ for _, t_ in items] + [note_line(n) for n in mic_notes]
            if tip and st != "OUT":
                cell.comment = Comment("\n".join(tip), "mic plot")
        r_out += 1
    sh.column_dimensions["A"].width = g["QL"][0]
    sh.column_dimensions["B"].width = g["scene"][0]
    for i in range(len(board)):
        sh.column_dimensions[get_column_letter(3 + i)].width = g["ch"][0]
    sh.freeze_panes = "C2"
    fit_zoom(sh, LAYOUT["grid"]["zoom"], len(hdr))
    sh.page_setup.orientation = "landscape"
    sh.page_setup.fitToWidth = 1
    sh.page_setup.fitToHeight = 0
    sh.sheet_properties.pageSetUpPr.fitToPage = True
    sh.print_title_rows = "1:1"

    def lay_out(ws, kind, keys, last_row=None):
        """column widths, font sizes (keeping bold / color) and zoom from LAYOUT[kind]; keys = column order"""
        lay = LAYOUT[kind]["cols"]
        last_row = last_row or ws.max_row
        for c, k in enumerate(keys, 1):
            w, sz = lay[k]
            ws.column_dimensions[get_column_letter(c)].width = w
            for r in range(2, last_row + 1):
                cell = ws.cell(r, c)
                if cell.value is not None and not isinstance(cell.value, CellRichText):
                    f = copy(cell.font); f.sz = sz; cell.font = f
        fit_zoom(ws, LAYOUT[kind]["zoom"], len(keys))

    def rx_text(b):
        for chans, unit, slots, signal in RECEIVERS:
            if b in chans:
                return f"{unit} {slots[chans.index(b)]} ({signal})"
        return None

    # --- Cast & Mics: who wears which mic pack, and on which board channel
    held = {}                                   # (actor, ch index) -> [[first, last], ...] stretches, role
    for i in range(len(board)):
        prev = None
        for x in scenes:
            st, a_, ro, f = x["cells"][i]
            if st == "SWITCH" or not a_:
                prev = None
                continue
            runs, role = held.setdefault((a_, i), [[], None])
            if prev == a_:
                runs[-1][1] = x
            else:
                runs.append([x, x])
            held[(a_, i)][1] = role or ro
            prev = a_
    mic_no = lambda i: MIC_NUMBER.get(board[i], board[i])
    span = lambda f, l: (f"QL {f['scene']} ({f['shown']})" if f is l else
                         f"QL {f['scene']}–{l['scene']} ({f['shown']} → {l['shown']})")
    ch_if_diff = lambda i: board[i] if board[i] != mic_no(i) else None
    cs = show.create_sheet("Cast & Mics")

    def cast_header(hdr, widths):
        cs.append(hdr)
        for c in range(1, len(hdr) + 1):
            h = cs.cell(1, c); h.font = bold; h.fill = fill(STYLE["head"]); h.alignment = center; h.border = box
        for c, w in enumerate(widths, 1):
            cs.column_dimensions[get_column_letter(c)].width = w
        cs.freeze_panes = "A2"

    if CAST_LAYOUT == "by mic":
        hdr = ["Character", "Actor", "Mic #", "Transmitter = board ch\n(only if not = mic #)", "When (if not the whole show)",
               "Also wears", "Receiver"]
        cast_keys = ["character", "actor", "mic", "ch", "when", "also", "receiver"]
        cast_header(hdr, [LAYOUT["cast"]["cols"][k][0] for k in cast_keys])
        for (a_, i), (runs, ro) in sorted(held.items(), key=lambda kv: (mic_no(kv[0][1]), kv[1][0][0][0]["scene"])):
            whole = len(runs) == 1 and runs[0][0] is scenes[0] and runs[0][1] is scenes[-1]
            when = None if whole else "\n".join(span(f, l) for f, l in runs)
            others = sorted({f"mic {mic_no(j)}" for (b_, j) in held if b_ == a_ and j != i})
            ch = ch_if_diff(i)
            cs.append([ro, a_, mic_no(i), ch, when, ", ".join(others) or None, rx_text(board[i])])
            for c in range(1, len(hdr) + 1):
                cell = cs.cell(cs.max_row, c); cell.border = box
                cell.alignment = center if c in (3, 4) else wrap
            cs.cell(cs.max_row, 3).font = Font(bold=True, size=12)
            if ch:
                cs.cell(cs.max_row, 4).font = Font(bold=True, color=TEXT_COLOR["DOWN"])
        if not RECEIVERS:                      # no receiver list for this show: no Receiver column
            cs.delete_cols(len(cast_keys))
            cast_keys = cast_keys[:-1]
        lay_out(cs, "cast", cast_keys)
        cs.append([])
        cs.append(["Sorted by mic number. An actor who changes mic packs has one row per pack (When says which scenes)."])
    else:
        # one block per actor, their mics in show order; actors who change mics are shaded pink with the order shown
        hdr = ["Actor", "Character", "Mic #", "Transmitter = board ch\n(only if not = mic #)", "When", "Receiver"]
        cast_keys = ["actor", "character", "mic", "ch", "when", "receiver"]
        cast_header(hdr, [LAYOUT["cast"]["cols"][k][0] for k in cast_keys])
        actors = {}
        for (a_, i), (runs, ro) in held.items():
            for f, l in runs:
                actors.setdefault(a_, []).append((f["scene"], i, f, l, ro))
        order = sorted(actors, key=lambda a_: min((mic_no(i), sc) for sc, i, *_ in actors[a_]))
        band = False
        for a_ in order:
            stints = sorted(actors[a_], key=lambda t: t[0])
            rows_ = []                         # merge back-to-back stretches on the same mic into one row
            for sc, i, f, l, ro in stints:
                if rows_ and rows_[-1][0] == i:
                    rows_[-1][1].append((f, l))
                else:
                    rows_.append([i, [(f, l)], ro])
            mics = [mic_no(i) for i, _, _ in rows_]
            swaps = len(set(mics)) > 1
            # name bold; the mic order under it plain and smaller
            label_a = (CellRichText([TextBlock(InlineFont(b=True, sz=LAYOUT["cast"]["cols"]["actor"][1]), a_),
                                     TextBlock(InlineFont(b=False, sz=LAYOUT["cast"]["cols"]["actor"][1] - 2),
                                               "\n(mic " + " → ".join(map(str, mics)) + ")")])
                       if swaps else a_)
            first_row = cs.max_row + 1
            for k, (i, spans, ro) in enumerate(rows_):
                whole = len(spans) == 1 and spans[0][0] is scenes[0] and spans[0][1] is scenes[-1]
                when = "whole show" if whole else "\n".join(span(f, l) for f, l in spans)
                mic = f"→ {mic_no(i)}" if k else mic_no(i)
                cs.append([label_a if k == 0 else None, ro, mic, ch_if_diff(i), when, rx_text(board[i])])
                for c in range(1, len(hdr) + 1):
                    cell = cs.cell(cs.max_row, c); cell.border = box
                    cell.alignment = center if c in (3, 4) else wrap
                    if band:
                        cell.fill = fill(STYLE["band"])
                m = cs.cell(cs.max_row, 3); m.font = Font(bold=True, size=12)
                if swaps:
                    m.fill = fill(STYLE["SWITCH"])
                if ch_if_diff(i):
                    cs.cell(cs.max_row, 4).font = Font(bold=True, color=TEXT_COLOR["DOWN"])
            a_cell = cs.cell(first_row, 1)
            a_cell.font = Font(bold=not swaps, size=LAYOUT["cast"]["cols"]["actor"][1])
            a_cell.alignment = Alignment(wrap_text=True, vertical="center")
            if cs.max_row > first_row:
                cs.merge_cells(start_row=first_row, start_column=1, end_row=cs.max_row, end_column=1)
            band = not band
        if not RECEIVERS:                      # no receiver list for this show: no Receiver column
            cs.delete_cols(len(cast_keys))
            cast_keys = cast_keys[:-1]
        lay_out(cs, "cast", cast_keys)
        cs.append([])
        cs.append(["One block per actor, in mic order. Pink mic # = this actor changes mic packs: rows are in show order "
                   "(→ = the next pack they get), and the actor's cell shows the whole order."])
    cs.append(["Transmitter = board ch is only filled in when it's not the plot's mic number (red)."
               + (" Receivers: see the Receivers tab." if RECEIVERS else "")])
    cs.append([f"Layout: CAST_LAYOUT in make_sheets.py ('by actor' or 'by mic')."])

    # --- Receivers: where each transmitter comes in
    if RECEIVERS:
        rv = show.create_sheet("Receivers")
        hdr = ["Transmitter\n= board ch", "Receiver", "Slot", "Signal", "Mic # in plot\n(if different)", "Who wears it (in order)"]
        rv.append(hdr)
        for c in range(1, len(hdr) + 1):
            h = rv.cell(1, c); h.font = bold; h.fill = fill(STYLE["head"]); h.alignment = center; h.border = box
        for chans, unit, slots, signal in RECEIVERS:
            for b, slot in zip(chans, slots):
                if b in board:
                    i = board.index(b)
                    order = sorted((f["scene"], a_) for (a_, j), (runs, ro) in held.items() if j == i for f, l in runs)
                    wears = "  →  ".join(a_ for k, (_, a_) in enumerate(order) if not k or order[k - 1][1] != a_)
                    plot_no = mic_no(i) if mic_no(i) != b else None
                else:
                    wears, plot_no = OTHER_CHANNELS.get(b, "(not in the mic plot)"), None
                rv.append([b, unit, slot, signal, plot_no, wears])
                for c in range(1, len(hdr) + 1):
                    cell = rv.cell(rv.max_row, c); cell.border = box
                    cell.alignment = center if c in (1, 3, 4, 5) else wrap
                rv.cell(rv.max_row, 1).font = Font(bold=True, size=12)
                if plot_no:
                    rv.cell(rv.max_row, 5).font = Font(bold=True, color=TEXT_COLOR["DOWN"])
                if signal.lower() == "analog":
                    rv.cell(rv.max_row, 4).fill = fill(STYLE["OFF"])
        lay_out(rv, "receivers", ["tx", "receiver", "slot", "signal", "plot", "who"])
        rv.freeze_panes = "A2"

    # --- Legend & Notes
    lg = show.create_sheet("Legend & Notes")
    legend = [("COLOR KEY (Mic Grid)", None), ("▲ Lead/solo (bold in the plot), mic ON. Board label ^Name, blue", "LEAD"),
              ("Mic ON", "ON"), ("Onstage, mic OFF", "OFF"),
              ("→ name = MIC SWITCH to that person, mic OFF", "SWITCH"),
              ("★ One line only, mic ON for the scene", "LINE")] + [
              (f"{sym} Mic changes during the scene: {MID_SAYS[k]}", k) for k, sym in MID.items() if k != "OFF-ON-OFF"] + [
              ("Offstage (mic OFF)", "OUT"), ("⚠ red = a show note (see the Show Notes tab); red border in the Mic Grid = a note about that mic", None),
              ("♪ = has a solo (see Run Sheet)", None), (SHARED_NOTE, None),
              ("† Purple border = changes after the early shows (re-store that scene by hand)", None),
              ("Hover over a Mic Grid cell for the role and the original comments", None), ("", None),
              ("RUN SHEET", None), ("Mics UP / DOWN = what changes vs the previous scene", None),
              ("RUN SHEET (ON NOW)", None), ("Mics ON = every mic that's on in this scene (↑ = just came up)", None),
              ("Mics OFF onstage = onstage with the mic off, or just went down (↓, red)", None),
              ("ALL ON except ... / ALL OFF except ... = the shorter way to say it (EXCEPT_LISTS in make_sheets.py, per run sheet)", None),
              ("ALL OTHERS OFF (on now) = every mic not in the ON column is off; the count says how many just went down", None),
              ("Text colors match the board: green = on, blue ▲ = lead / ♪ solo, purple ★ = one line, magenta = switch, red = down", None),
              ("GO cue colors: " + ", ".join(f"{k} = {what}" for k, what, _ in CUE_TYPES) + ". Orange cell = has a QLab cue (sound or projection)", None),
              ("SCENE NAME SYMBOLS (sheet / board)", None)] + [
              (f"{sym} / {bsym or '(not on the board)'} = {what}", None) for _, sym, bsym, what in TITLE_MARKS] + [("", None),
              ("Pg = script page", None),
              ("QL = scene number on the board", None)]
    legend += [(f"Ch {b} = mic pack {m}", None) for b, m in MIC_NUMBER.items() if b in board]
    missing = [c for c in range(1, max(board) + 1) if c not in board]
    if missing:
        legend.append((f"Not in the plot (never touched by the script): ch {', '.join(map(str, missing))}", None))
    legend += [("", None), ("BOARD LABELS (the default Mapping in SCRIPT INPUT; change it there)", None)]
    legend += [(f"{lab:10} {col:8} mic {mic:4}  {what}", st) for st, lab, col, mic, what in BOARD_KEY]
    other = ", ".join(f"ch {c} ({t})" for c, t in sorted(OTHER_CHANNELS.items()))
    legend += [(f"Channels not in the plot{' (' + other + ')' if other else ''} keep their own label, color and on/off", None)]
    legend += [("", None), ("GENERAL NOTES (comments above the header, e.g. on cell A1)", None)]
    legend += [(t, None) for t in general]
    legend += [("", None), ("QUESTIONS (comments with a ?)", None)] + [(t, None) for t in questions]
    if show_notes:
        legend += [("", None), ("SHOW NOTES (also on their scenes in the run sheets)", None)] + [(note_line(n), None) for n in show_notes]
    for r, (t, k) in enumerate(legend, 1):
        cell = lg.cell(r, 1, t or None); cell.alignment = Alignment(wrap_text=True)
        if k:
            cell.fill = fill(STYLE[k]); cell.border = box
        if t.isupper() or t.startswith(("COLOR KEY", "BOARD LABELS", "GENERAL NOTES", "QUESTIONS")):
            cell.font = bold
    lay_out(lg, "legend", ["text"])

    if show_notes:          # --- Show Notes: everything to remember / fix while running, in show order
        sn = show.create_sheet("Show Notes")
        sn.append(["From QL", "To QL", "Ch", "Kind", "Note"])
        for c in range(1, 6):
            sn.cell(1, c).font = bold; sn.cell(1, c).fill = fill(STYLE["head"])
        for n in sorted(show_notes, key=lambda n: (n["frm"] is None, n["frm"] or 0)):
            sn.append([n["frm"], n["to"] if n["to"] != n["frm"] else None, n["ch"], NOTE_KINDS[n["kind"]], n["note"]])
            for c in range(1, 6):
                sn.cell(sn.max_row, c).alignment = wrap; sn.cell(sn.max_row, c).border = box
            sn.cell(sn.max_row, 4).font = Font(bold=True, color="C00000")
        for col, w in zip("ABCDE", (9, 9, 6, 13, 100)):
            sn.column_dimensions[col].width = w
        sn.sheet_view.zoomScale = 130

    sw = show.create_sheet("Mic Switches")
    sw.append(["QL", "During", "Board Ch", "From", "To"])
    for c in range(1, 6):
        sw.cell(1, c).font = bold; sw.cell(1, c).fill = fill(STYLE["head"])
    seen = set()
    for x in scenes:
        for i, (st, a_, ro, f) in enumerate(x["cells"]):
            if st == "SWITCH" and (i, f, a_) not in seen:
                seen.add((i, f, a_))
                sw.append([x["scene"], x["shown"], board[i], f, a_])
    for r in range(2, sw.max_row + 1):
        sw.cell(r, 1).font = bold; sw.cell(r, 5).font = Font(bold=True, color=T["SWITCH"])
        for c in range(1, 6):
            sw.cell(r, c).border = box
            sw.cell(r, c).alignment = center if c in (1, 3) else wrap
    sw.freeze_panes = "A2"
    lay_out(sw, "switches", ["QL", "during", "ch", "frm", "to"])

    cm = show.create_sheet("Mic Assignments")
    cm.append(["Board Ch", "Who has it (in order)"])
    for c in range(1, 3):
        cm.cell(1, c).font = bold; cm.cell(1, c).fill = fill(STYLE["head"])
    for i, b in enumerate(board):
        seq = []
        for x in scenes:
            st, a_, ro, f = x["cells"][i]
            if st != "SWITCH" and a_ and (not seq or seq[-1][0] != a_):
                seq.append((a_, ro, x["shown"]))
        cm.append([label(b).replace("\n", " "), "  →  ".join(f"{p} ({ro}) from {t}" if k else f"{p} ({ro})"
                                                           for k, (p, ro, t) in enumerate(seq))])
    for r in range(2, cm.max_row + 1):
        cm.cell(r, 1).font = bold
        cm.cell(r, 2).alignment = wrap
    cm.freeze_panes = "A2"
    lay_out(cm, "assignments", ["ch", "who"])
    show_path = os.path.join(out_dir, f"{name} - SHOW.xlsx")
    for ws in show.worksheets:
        if ws.sheet_view.zoomScale is None:
            ws.sheet_view.zoomScale = LAYOUT["other"]["zoom"]
    made = snapshot(show)
    keep_from = a.keep_from or (show_path if os.path.exists(show_path) else None)
    if keep_from and not a.no_keep:
        carry_over(keep_from, show)
    save_made(show, made)
    clean(show)
    show.save(show_path)
    fix_rich_text(show_path)

    # ================= SCRIPT INPUT sheet =================
    sc = openpyxl.Workbook()

    def header(w, cols, widths=None):
        w.append(cols)
        for c in range(1, len(cols) + 1):
            w.cell(1, c).font = bold; w.cell(1, c).fill = fill(STYLE["head"]); w.cell(1, c).alignment = center
        for i, wd in enumerate(widths or [], 1):
            w.column_dimensions[get_column_letter(i)].width = wd

    st_ = sc.active
    st_.title = "Settings"
    header(st_, ["setting", "value", "options / meaning"], [22, 12, 120])
    for row in [
        ("first_scene_number", scenes[0]["scene"] if scenes else FIRST_SCENE, "QL scene number for the first row (the rest follow the scene column, gaps included). Scenes outside the range this run writes are never touched"),
        ("scene_step", 1, "gap between scene numbers (e.g. 5 leaves room to insert scenes on the board later)"),
        ("existing_scenes", "merge", "if the base file already has a scene in that slot: merge (keep it; only the modes below decide what changes) | replace (rebuild it) | skip (leave it alone)"),
        ("mutes", "fill", "on/off buttons.  fill = write new scenes; in scenes the base file already has, don't overwrite, just list differences | set = always write | check = never write, list differences | keep = never touch"),
        ("names", "fill", "channel labels.  fill | set | check | keep"),
        ("colors", "fill", "channel colors.  fill | set | check | keep"),
        ("icons", "keep", "channel icons.   fill | set | check | keep"),
        ("titles", "fill", "scene titles.    fill | set | check | keep"),
        ("comments", "fill", "scene comments (cue).  fill | set | check | keep"),
        ("template_file", TEMPLATE_FILE, "new scenes are copied from this .CLF (path from this sheet's folder). Everything a scene doesn't recall comes from it, so use a file saved from your board. Blank = the base file, or the blank QL5 file"),
        ("template_scene", TEMPLATE_SCENE, "current = the board state saved in that file (full show files) | a stored scene number"),
        ("focus", "auto", "auto = each scene only recalls the managed channels (Channels tab), for the parameters this run sets | none = no Focus | a scene number = copy that scene's Focus"),
        ("focus_params", "auto", "auto = ON if mutes are set, Name if names/colors/icons are set | or list them, e.g. ON, Name, Fader. Choices: HA, Input Patch, Digital Gain, HPF, EQ, Dynamics 1, Dynamics 2, Delay, Insert, Insert Patch, Direct Out, Mix Send, Mix On, Matrix Send, Matrix On, Fader, ON, To ST, Mono, Name, ALL"),
    ]:
        st_.append(list(row))

    s = sc.create_sheet("Scenes")
    head = ["scene", "title", "comment", "set_mutes", "set_names", "set_colors", "set_icons"] + [f"ch{b}" for b in board]
    header(s, head)
    for x in scenes:
        go = [t for t in x["cue"] if cue_type(t) not in OFF_BOARD_CUES]      # sound / projection cues stay off the board
        cue = re.sub(r"^(Cue start|Cue is|Cue)\s*:?\s*", "", " / ".join(go))
        vals = [x["scene"], x["board_title"], cue[:32], "", "", "", ""]
        vals += [f"{st} {a_}" if a_ else st for st, a_, ro, f in x["cells"]]
        s.append(vals)
        for i, (st, *_) in enumerate(x["cells"]):
            s.cell(s.max_row, 8 + i).fill = fill(STYLE[st])
    for col in range(1, len(head) + 1):
        s.column_dimensions[get_column_letter(col)].width = 12
    s.column_dimensions["B"].width = 18
    s.column_dimensions["C"].width = 34
    s.freeze_panes = "H2"

    mp = sc.create_sheet("Mapping")
    header(mp, ["state", "meaning", "mic", "label", "color", "icon"], [10, 40, 8, 12, 12, 12])
    for row in [(st, what, mic, lab.replace("Name", "{name}"), col, "keep") for st, lab, col, mic, what in BOARD_KEY]:
        mp.append(list(row))
        mp.cell(mp.max_row, 1).fill = fill(STYLE[row[0]])
    mp.append([])
    for t in ["Each state in the Scenes grid is turned into these settings. Change any cell to change what that state does.",
              "mic: on | off | keep",
              "label: text with {name} where the person's name goes (8 characters max on the board), or keep",
              "color: Blue Orange Yellow Purple Cyan Magenta Red Green Off | person (People tab) | channel (Channels tab) | keep",
              "icon: an icon name (teach names with the learn-icons command) | #number | person | channel | keep",
              "Add your own states by adding a row (e.g. SOLO) and typing that word in the Scenes grid.",
              "A value typed on an 'Override' tab beats this table for that one scene + channel."]:
        mp.append([t])

    pp = sc.create_sheet("People")
    header(pp, ["person", "color", "icon"], [14, 12, 12])
    seen_p = []
    for x in scenes:
        for st, a_, ro, f in x["cells"]:
            if a_ and a_ not in seen_p:
                seen_p.append(a_)
                pp.append([a_, "", ""])

    chs = sc.create_sheet("Channels")
    header(chs, ["board_ch", "managed", "color", "icon", "note"], [10, 10, 12, 12, 40])
    for b in board:
        chs.append([b, "Y", "", "", f"mic pack {MIC_NUMBER.get(b, b)}"])

    for what in ("Mic", "Color", "Icon", "Label"):
        ov = sc.create_sheet(f"Override - {what}")
        header(ov, ["scene", "title"] + [f"ch{b}" for b in board])
        for x in scenes:
            ov.append([x["scene"], x["board_title"]])
        ov.column_dimensions["B"].width = 18
        ov.freeze_panes = "C2"

    rd = sc.create_sheet("How to read")
    for t in ["Scenes grid: each ch cell = STATE + name of whoever has that mic pack. The Mapping tab says what each state does on the board.",
              "States: ON = mic on | OFF = onstage, mic off | OUT = offstage | SWITCH = mic pack moving (name = incoming person) | LINE = one line only, mic on | LEAD = main singer/talker, mic on",
              "Override tabs (Mic / Color / Icon / Label): same grid, blank. Type a value to force it for that scene + channel.",
              "set_mutes / set_names / set_colors / set_icons columns: blank = use Settings; Y = force on for this scene; N = don't touch it in this scene.",
              "People: color/icon per person (used when Mapping says 'person'). Channels: managed = N means never touch that channel.",
              "Board limits: scene title 16 characters, comment 32, channel label 8. Longer text is cut off."]:
        rd.append([t])
    rd.column_dimensions["A"].width = 150
    script_path = os.path.join(out_dir, f"{name} - SCRIPT INPUT.xlsx")
    clean(sc)
    sc.save(script_path)
    fix_rich_text(script_path)
    print(f"{len(scenes)} scenes, channels {board}")
    print(f"wrote {show_path}\nwrote {script_path}")


if __name__ == "__main__":
    main()
