#!/usr/bin/env python3
"""
plot_to_input.py - OPTIONAL helper: turn a color-coded mic plot (.xlsx) into the plain-text PLOT INPUT
sheet that make_sheets.py reads. You can also write the PLOT INPUT sheet by hand and skip this.

    python3 plot_to_input.py "shows/My Show/My Show mic plot.xlsx" --out "shows/My Show/My Show - PLOT INPUT.xlsx"

Always open the result and check it: anything it couldn't place is listed on the Notes tab.

HOW IT READS THE COLORED PLOT
  * Header row: one cell says "Song/Scene" (any column). Scene names go in that column; the cells
    to its right hold the BOARD CHANNEL number of each mic column (1, 2, ... 15), or text
    like "16 (17 on board)" meaning mic pack 16 is on board channel 17.
  * One row per scene below it. Blank rows are skipped.
  * A row whose scene cell starts with "ACT" starts a new act. If it has MIC SWITCH cells,
    an "INTERMISSION" scene is added (all mics off, those switches happen there).
  * Mic cells: "Actor (Role)" and a fill color:
        green  = ON                yellow = OFF (onstage, mic off)
        pink   = SWITCH            no fill / empty = offstage (blank)
    Colors are matched to the nearest of the colors in STATE_COLORS below, so shades can vary.
    Bold name on a green cell = LEAD. Bold scene name = shared (shared-lead / ensemble number).
  * Merged cells count for every row they cover.
  * Comments, sorted by how they START:
        on a scene name:  "Cue..."                    -> cue column
                          anything else               -> notes column
        on a mic cell:    "One line..."               -> LINE + "line: ..."  (a LEAD cell stays LEAD)
                          "Solo..." / "1 solo..."     -> "solo: ..."
                          mentions "first 2 shows"    -> "early shows: ..."
                          contains "?"                -> "question: ..."
                          anything else               -> "note: ..."
        above the header row (e.g. cell A1)           -> Notes tab (move these onto the right cell!)
  * Any other text in a scene's row (outside the mic columns) goes in the notes column.
"""
import argparse, html, re, sys, warnings, zipfile
import openpyxl
from openpyxl.styles import PatternFill, Font, Alignment
from openpyxl.utils import get_column_letter

# ------------------------------------------------------------------ settings you can change
STATE_COLORS = {"ON": "D9EAD3", "OFF": "FFF2CC", "SWITCH": "F4CCDB"}   # fill colors in the original plot
ONE_LINE = ("one line", "just has one line")
SOLO = re.compile(r"^(one |1 |just )?(solo|1st|2nd|first|second)\b|\bsolo\b", re.I)
LATER_SHOW_WORDS = ("first 2 shows", "1st 2 shows", "first two shows", "1st two shows")
# ----------------------------------------------------------------------------------------

warnings.filterwarnings("ignore")
# colors in the PLOT INPUT sheet are only there to make it easier to read; make_sheets ignores them
LOOK = dict(ON="D9EAD3", LEAD="C9DAF8", LINE="D9D2E9", OFF="FFF2CC", SWITCH="F4CCDB", head="A2C4C9")


def read_comments(path, ws):
    """cell ref -> list of comment texts. Threaded comments are read straight from the file (openpyxl
    drops comments on merged cells); replies are added to their thread."""
    out = {}
    with zipfile.ZipFile(path) as z:
        for n in z.namelist():
            if n.startswith("xl/threadedComments/"):
                for m in re.finditer(r'<(?:\w+:)?threadedComment\b([^>]*)>(.*?)</(?:\w+:)?threadedComment>',
                                     z.read(n).decode(), re.S):
                    ref = re.search(r'\bref="([A-Z]+\d+)"', m.group(1)).group(1)
                    txt = re.search(r'<(?:\w+:)?text[^>]*>(.*?)</(?:\w+:)?text>', m.group(2), re.S)
                    t = html.unescape(txt.group(1) if txt else "").replace("\xa0", " ").strip()
                    if "parentId=" in m.group(1) and out.get(ref):
                        out[ref][-1] += f" {t}" if t.startswith("(") else f" ({t})"   # a reply: keep with its comment
                    elif t:
                        out.setdefault(ref, []).append(t)
    for row in ws.iter_rows():          # old-style notes (skip the threaded-comment placeholders)
        for c in row:
            if c.comment and "[Threaded comment]" not in c.comment.text and c.coordinate not in out:
                out[c.coordinate] = [c.comment.text.strip()]
    return out


def color_distance(a, b):
    return sum((int(a[i:i + 2], 16) - int(b[i:i + 2], 16)) ** 2 for i in (0, 2, 4))


def state_of(cell):
    if not cell.fill or cell.fill.fill_type != "solid" or cell.fill.fgColor.type != "rgb":
        return "OUT"
    rgb = cell.fill.fgColor.rgb[-6:]
    if rgb.upper() in ("FFFFFF", "000000"):
        return "OUT"
    best = min(STATE_COLORS, key=lambda s: color_distance(rgb, STATE_COLORS[s]))
    if color_distance(rgb, STATE_COLORS[best]) > 3 * 40 ** 2:
        print(f"warning: {cell.coordinate} has an unknown color #{rgb}, treated as {best}", file=sys.stderr)
    return best


def kind_of(t):
    """What a mic-cell comment is, from how it starts (see the top of this file)."""
    low = t.lower()
    if low.startswith(ONE_LINE):
        return "line"
    if any(w in low for w in LATER_SHOW_WORDS):
        return "early shows"
    if SOLO.search(t):
        return "solo"
    if "?" in t:
        return "question"
    return "note"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("plot")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()

    wb = openpyxl.load_workbook(a.plot)
    ws = wb.active
    comments = read_comments(a.plot, ws)
    parent = {}
    for r in ws.merged_cells.ranges:
        for row in range(r.min_row, r.max_row + 1):
            for col in range(r.min_col, r.max_col + 1):
                parent[(row, col)] = (r.min_row, r.min_col)
    top = lambda row, col: ws.cell(*parent.get((row, col), (row, col)))
    ref = lambda row, col: f"{get_column_letter(col)}{row}"
    clean = lambda t: t.replace("|", "/").replace("\n", " ").strip()

    # --- header cell ("Song/Scene"); scene names are in its column, mic numbers to its right
    hrow, tcol = next(((r, c) for r in range(1, ws.max_row + 1) for c in range(1, ws.max_column + 1)
                       if str(ws.cell(r, c).value or "").strip().lower().startswith("song")), (None, None))
    if hrow is None:
        sys.exit("couldn't find the header: put 'Song/Scene' above the scene names")

    def header_channel(v):   # "16 (17 on board)" = mic 16 on board channel 17
        if isinstance(v, (int, float)):
            return int(v), None
        m = re.match(r"\s*(\d+)\D*?(\d+)\s*on board", str(v or ""), re.I)
        if m:
            return int(m.group(2)), int(m.group(1))
        m = re.match(r"\s*(\d+)\s*$", str(v or ""))
        return (int(m.group(1)), None) if m else (None, None)
    mic_cols, board, mic_no = [], [], {}
    for c in range(tcol + 1, ws.max_column + 1):
        ch, mn = header_channel(ws.cell(hrow, c).value)
        if ch is not None:
            mic_cols.append(c); board.append(ch)
            if mn is not None and mn != ch:
                mic_no[ch] = mn
    general = [t for r in range(1, hrow) for c in range(1, ws.max_column + 1) for t in comments.get(ref(r, c), [])]
    general += [t for c in range(1, ws.max_column + 1) if c not in mic_cols for t in comments.get(ref(hrow, c), [])]
    general += [f"Ch {b}: {t}" for c, b in zip(mic_cols, board) for t in comments.get(ref(hrow, c), [])]

    # --- read scenes
    act = sum(1 for r in range(1, hrow)          # an "ACT 1" label above the header row
              if any(str(ws.cell(r, c).value or "").strip().upper().startswith("ACT ") for c in range(1, tcol + 1)))
    act = max(act, 1)
    scenes = []
    for r in range(hrow + 1, ws.max_row + 1):
        title = str(ws.cell(r, tcol).value or "").strip()
        if not title:
            continue
        if title.upper().startswith("ACT"):
            switches = [i for i, c in enumerate(mic_cols) if str(top(r, c).value or "").strip().upper() == "MIC SWITCH"]
            if switches:   # switches on the act row happen in an intermission scene before the act
                scenes.append(dict(act=act, title="INTERMISSION", shared=False, cue=[],
                                   notes=["All mics off; mic switches happen here"],
                                   cells=[["SWITCH", None, None, []] if i in switches else ["OUT", None, None, []]
                                          for i in range(len(mic_cols))]))
            act += 1
            continue
        cells = []
        for i, c in enumerate(mic_cols):
            cell = top(r, c)
            st = state_of(cell)
            if st == "ON" and cell.font and cell.font.b:
                st = "LEAD"
            v = str(cell.value).strip() if cell.value is not None else ""
            actor = role = None
            if v and v.upper() != "MIC SWITCH":
                m = re.match(r"(.*?)\s*\((.*)\)\s*$", v)
                actor, role = (m.group(1).strip(), m.group(2).strip()) if m else (v, "")
            notes = []
            for t in comments.get(ref(r, c), []):
                k = kind_of(t)
                if k == "line":
                    if st != "LEAD":
                        st = "LINE"
                    t = re.sub(r"^(" + "|".join(ONE_LINE) + r")\s*[:-]?\s*", "", t, flags=re.I)
                notes.append((k, clean(t)))
            cells.append([st, actor, role, notes])
        tc = comments.get(ref(r, tcol), [])
        cue = [re.sub(r"^Cue( start| is)?\s*:?\s*", "", t, flags=re.I) for t in tc if t.lower().startswith("cue")]
        notes = [t for t in tc if not t.lower().startswith("cue")]
        notes += [str(ws.cell(r, c).value).strip() for c in range(1, ws.max_column + 1)
                  if c != tcol and c not in mic_cols and ws.cell(r, c).value is not None
                  and parent.get((r, c), (r, c)) == (r, c)]
        shared = bool(ws.cell(r, tcol).font and ws.cell(r, tcol).font.b)
        scenes.append(dict(act=act, title=title, shared=shared, cue=cue, notes=notes, cells=cells))

    # --- for each switch: who it goes from (last person on that pack) and to (next person on it)
    for i in range(len(mic_cols)):
        owner = None
        for k, x in enumerate(scenes):
            cell = x["cells"][i]
            if cell[0] == "SWITCH":
                nxt = next((y["cells"][i][1] for y in scenes[k + 1:] if y["cells"][i][0] != "SWITCH" and y["cells"][i][1]), None)
                cell[1], cell[2] = f"{owner or '?'} > {nxt or '?'}", None
            elif cell[1]:
                owner = cell[1]

    write_plot_input(a.out, scenes, board, mic_no, general)
    print(f"{len(scenes)} scenes, channels {board}\nwrote {a.out}")
    if general:
        print(f"check the Notes tab: {len(general)} general note(s)")


def write_plot_input(path, scenes, board, mic_no, general=()):
    """write a PLOT INPUT sheet. scenes: dicts with act, title, shared, cue, notes, cells = [state, actor, role,
    [(kind, text)]] per channel (may be empty: a blank sheet to fill in). Also used by new_show.py."""
    out = openpyxl.Workbook()
    p = out.active
    p.title = "Plot"
    head = ["act", "scene", "page", "cue", "sq", "pq", "shared", "notes"] + [f"ch{b}" + (f" (mic {mic_no[b]})" if b in mic_no else "") for b in board]
    p.append(head)
    for c in range(1, len(head) + 1):
        h = p.cell(1, c); h.font = Font(bold=True); h.fill = PatternFill("solid", fgColor=LOOK["head"])
    for x in scenes:
        vals = [x["act"], x["title"], "", "\n".join(x["cue"]), "", "", "Y" if x["shared"] else "", "\n".join(x["notes"])]
        for st, actor, role, notes in x["cells"]:
            if st == "OUT" and not notes:
                vals.append("")        # offstage: leave blank
                continue
            main = st if st != "OUT" else "OUT"
            if actor:
                main += f" {actor}" + (f" ({role})" if role else "")
            vals.append(" | ".join([main] + [f"{k}: {t}" for k, t in notes]))
        p.append(vals)
        for i, (st, *_) in enumerate(x["cells"]):
            if st in LOOK:
                p.cell(p.max_row, 9 + i).fill = PatternFill("solid", fgColor=LOOK[st])
    for c in range(1, len(head) + 1):
        p.column_dimensions[get_column_letter(c)].width = 16
    p.column_dimensions["A"].width = 5
    p.column_dimensions["B"].width = 28
    p.column_dimensions["C"].width = 6
    p.column_dimensions["D"].width = 30
    p.column_dimensions["E"].width = 24
    p.column_dimensions["F"].width = 24
    p.column_dimensions["G"].width = 8
    p.column_dimensions["H"].width = 30
    for row in p.iter_rows(min_row=2):
        for c in row:
            c.alignment = Alignment(wrap_text=True, vertical="top")
    p.freeze_panes = "C2"

    n = out.create_sheet("Notes")
    n.append(["General notes (not tied to one scene). Comments from above the header of the colored plot land here: "
              "if one belongs to a person in a scene, move it into that cell on the Plot tab."])
    n.cell(1, 1).font = Font(bold=True)
    for t in general:
        n.append([t])
    n.column_dimensions["A"].width = 140

    h = out.create_sheet("How to fill this in")
    for t in HOW_TO:
        h.append([t])
    h.column_dimensions["A"].width = 140
    for ws in out.worksheets:          # Excel "repairs" files with empty text cells
        for row in ws.iter_rows():
            for c in row:
                if isinstance(c.value, str) and not c.value.strip():
                    c.value = None
    out.save(path)
    from make_sheets import fix_rich_text   # store text the way Excel expects (no repair prompt)
    fix_rich_text(path)


HOW_TO = [
    "PLOT tab: one row per scene, in show order. Only the TEXT counts; the cell colors are just to make it easier to read.",
    "Full guide: docs/PLOT_INPUT.md in the scripts folder.",
    "",
    "act      act number (1, 2). The SHOW sheet puts an act bar where it changes.",
    "scene    scene / song name",
    "page     script page (any text, e.g. 42 or 1.12). Optional; the Pg column of the run sheets.",
    "cue      GO cue (also the scene comment on the board, 32 characters). Several cues: one per line.",
    "         A cue starting with a type gets that type's color in the SHOW sheet: LQ 12: ..., FADE: ..., BAND: ...",
    "sq       QLab sound cues for this scene, one per line, e.g.  SQ12: Thunder (1.4)",
    "pq       projection cues, one per line, e.g.  PQ4: Moon (2.10). Same idea as sq.",
    "         sq / pq can be left empty, or the columns deleted. (lq and band columns work the same way if you add them.)",
    "         Sound / projection cues show at the bottom of the GO cue cell (orange), put a symbol in front of the scene",
    "         name (TITLE_MARKS setting), and are never sent to the board's comment.",
    "shared   Y = shared-lead / ensemble number (◆ in the SHOW sheet; nothing on the board)",
    "notes    anything else about the scene, one per line. A note with a ? also goes to Questions.",
    "chN      one column per BOARD channel. 'ch17 (mic 16)' = mic pack 16 is on board channel 17.",
    "         Channels with no column are never touched.",
    "",
    "MIC CELLS:  STATE Name (Role) | kind: text | kind: text",
    "  ON      mic on                         e.g.  ON Ana (Queen)",
    "  LEAD    mic on, main singer/talker     e.g.  LEAD Ana (Queen)",
    "  LINE    mic on, one line only          e.g.  LINE Ben (Jester) | line: \"Who goes there?\"",
    "  OFF     onstage, mic off               e.g.  OFF Cara (Maid)",
    "  SWITCH  mic pack moving, mic off       e.g.  SWITCH Eli > Gus   (from > to)",
    "  blank   offstage, mic off",
    "  (Role) is optional. Name can be left out: the last name in that column is used.",
    "",
    "Notes on a mic cell go after a |, each starting with its kind:",
    "  solo: ...          a solo (♪ in the SHOW sheet)",
    "  line: ...          the words of a one-liner (start with 1st:, 2nd: ... to show the order)",
    "  early shows: ...   different in the first shows: † flag, re-store that scene by hand later",
    "  question: ...      goes to Questions",
    "  note: ...          anything else",
    "",
    "NOTES tab: general notes, one per row.",
]


if __name__ == "__main__":
    main()
