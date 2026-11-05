#!/usr/bin/env python3
"""Builds the example show in "examples/Example Show/" from scratch, running every step the way you would
for a real show. Each file it makes is an example of something you provide or get back:

  Example mic plot.xlsx            a color-coded mic plot (optional starting point; every rule used once,
                                   the second tab says which cell shows which rule)
  Example - PLOT INPUT.xlsx        drafted from it by plot_to_input.py, then page / sq / pq / cue lines added
                                   the way you'd add them by hand
  show_settings.py                 the show's own settings (receivers, first scene number ...)
  Example - SHOW.xlsx              made by make_sheets.py (run sheets, grid, cast, receivers ...)
  Example - SCRIPT INPUT.xlsx      made by make_sheets.py (board mapping, settings)
  output/Example scenes.CLF        made by mic_plot_to_clf.py (scenes 100-108, to load into the board)

    python3 examples/build_example.py
"""
import os, subprocess, sys
import openpyxl
from openpyxl.comments import Comment
from openpyxl.styles import PatternFill, Font, Alignment

GREEN, YELLOW, PINK = "D9EAD3", "FFF2CC", "F4CCDB"
fill = lambda h: PatternFill("solid", fgColor=h)

wb = openpyxl.Workbook()
ws = wb.active
ws.title = "Mic Plot"

ws["A1"] = "Green = mic on, yellow = onstage but mic off, pink = mic switch. Bold name = lead. Bold song = shared-lead number."
ws["A1"].comment = Comment("Comments up here (above the header) end up under General Notes.", "example")
ws["A3"] = "ACT 1"
header = ["Song/Scene", 1, 2, 3, 4, 5, "6 (7 on board)", "Notes"]
for c, v in enumerate(header, 1):
    ws.cell(4, c, v).font = Font(bold=True)

# each cell: (text, color, bold, comment)
G = lambda t, b=False, cm=None: (t, GREEN, b, cm)
Y = lambda t, cm=None: (t, YELLOW, False, cm)
SW = ("MIC SWITCH", PINK, True, None)
_ = (None, None, False, None)       # offstage: no fill

rows = [
    # (row, title, title bold, title comment, [ch1..ch6], notes column)
    (5, "1. Opening", False, "Cue: top of show",
     [G("Ana (Queen)", True), G("Ben (Jester)"), G("Cara (Maid)"), G("Dev (King)"), G("Eli (Guard)"), G("Fay (Witch)")], None),
    (6, "Scene after Opening", False, "Cue: lights shift after the bow",
     [G("Ana (Queen)", True), G("Ben (Jester)", cm="One line: \"Who goes there?\""), Y("Cara (Maid)"), _, _, _], None),
    (7, "2. Big Number", True, None,
     [G("Ana (Queen)"), G("Ben (Jester)"), G("Cara (Maid)", cm="Solo \"first verse\""),
      G("Dev (King)", cm="Solo 2nd verse \"on the hill\""), G("Eli (Guard)"), G("Fay (Witch)")], None),
    (8, "3. Duet", False, None,
     [G("Ana (Queen)", True), Y("Ben (Jester)"), _, G("Dev (King)", True), SW, _], None),
    (9, "Scene after Duet", False, None,
     [Y("Ana (Queen)"), _, _, Y("Dev (King)"), G("Gus (Messenger)", cm="Not sure he's on for this one?"), _],
     "Blackout at the end"),
    (10, "ACT 2", False, None, [_, SW, _, _, _, _], None),
    (11, "4. Entr'acte", False, None,
     [_, G("Hal (Ghost)"), _, _, _, G("Fay (Witch)", cm="Mic stays off for the first 2 shows")], None),
    (12, "5. Finale", False, "Cue: music starts",
     [G("Ana (Queen)", True), G("Hal (Ghost)"), G("Cara (Maid)"), G("Dev (King)"), G("Gus (Messenger)"), G("Fay (Witch)")], None),
    (13, "6. Bows", False, None,
     [None, G("Hal (Ghost)"), G("Cara (Maid)"), G("Dev (King)"), G("Gus (Messenger)"), G("Fay (Witch)")], None),
]
for r, title, tb, tcm, cells, note in rows:
    t = ws.cell(r, 1, title)
    t.font = Font(bold=tb or title.startswith("ACT"))
    if tcm:
        t.comment = Comment(tcm, "example")
    for i, cell in enumerate(cells):
        if cell is None:        # covered by the merged cell above
            continue
        text, color, b, cm = cell
        x = ws.cell(r, 2 + i, text)
        if color:
            x.fill = fill(color)
        x.font = Font(bold=b)
        if cm:
            x.comment = Comment(cm, "example")
    if note:
        ws.cell(r, 8, note)
ws.merge_cells("B12:B13")       # Ana's cell spans Finale and Bows: counts for both rows
ws.column_dimensions["A"].width = 22
for col in "BCDEFG":
    ws.column_dimensions[col].width = 16
ws.column_dimensions["H"].width = 22
for row in ws.iter_rows(min_row=4):
    for c in row:
        c.alignment = Alignment(wrap_text=True, vertical="center")

ex = wb.create_sheet("How this example works")
for line in [
    "make_sheets.py reads only the FIRST tab. This tab is just an explanation.",
    "",
    "A1 (above the header): its comment goes to General Notes.",
    "A3 'ACT 1' above the header: starts Act 1.",
    "Row 4 header: 'Song/Scene' above the scene names, then the BOARD CHANNEL number of each mic column.",
    "   '6 (7 on board)' = mic pack 6 is on board channel 7 (ch 6 is never touched). 'Notes' is not a number, so it's not a mic column.",
    "B5 bold on green: Ana is a LEAD (▲ in the sheets, ^Ana in red on the board).",
    "A5 comment 'Cue: ...': GO cue for that scene, and the scene comment on the board.",
    "C6 comment 'One line: ...': LINE, mic on, *Ben on the board, line shown in the Run Sheet.",
    "D6 yellow: Cara onstage, mic off. Empty cells with no fill: offstage, mic off.",
    "A7 bold scene name: shared-lead / ensemble number (◆ in the SHOW sheet only).",
    "D7, E7 comments starting 'Solo': solos (♪), listed in the Run Sheet.",
    "F8 pink MIC SWITCH: ch 5 goes from Eli to Gus (the next person in that column), mic off.",
    "F9 comment with '?': listed under Questions.",
    "H9 text in the Notes column: becomes a note for that scene.",
    "Row 10 'ACT 2' with a MIC SWITCH: an INTERMISSION scene is added, all mics off, ch 2 goes Ben -> Hal.",
    "G11 comment mentioning 'first 2 shows': flagged † (re-store that scene by hand after those shows).",
    "B12:B13 merged: Ana counts as green in both Finale and Bows.",
]:
    ex.append([line])
ex.column_dimensions["A"].width = 130

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
SHOW = os.path.join(HERE, "Example Show")
os.makedirs(SHOW, exist_ok=True)
run = lambda *args: subprocess.run([sys.executable, *args], check=True, cwd=TOOLS)

# 1. the color-coded plot
colored = os.path.join(SHOW, "Example mic plot.xlsx")
wb.save(colored)
sys.path.insert(0, TOOLS)
from make_sheets import fix_rich_text
fix_rich_text(colored)
print("wrote", colored)

# 2. the show's settings
with open(os.path.join(SHOW, "show_settings.py"), "w", encoding="utf-8") as f:
    f.write('''# Example show - settings that differ from default_settings.py (see docs/SETTINGS.md)

OUTPUT_NAME = "Example"
FIRST_SCENE = 100
TEMPLATE_FILE = ""          # "" = blank QL5 file. For a real show: a file saved from your board, e.g. "board files/board.CLF"

# transmitter number = board channel. Ch 6 has a receiver but no column in the plot (a spare handheld).
RECEIVERS = [((1, 2, 3, 4), "Rack ULXD4Q", ["mic 1", "mic 2", "mic 3", "mic 4"], "Dante"),
             ((5, 6, 7), "QLXD4 rack", ["top", "middle", "bottom"], "Analog")]
OTHER_CHANNELS = {6: "Spare handheld (not in the plot)"}

# a show-specific title shortening, added to the defaults
TITLE_SHORTEN = TITLE_SHORTEN + [(r"^Reprise: ", "Rep ")]
''')

# 3. draft the PLOT INPUT from the colored plot, then add what you'd add by hand
plot_input = os.path.join(SHOW, "Example - PLOT INPUT.xlsx")
run("plot_to_input.py", colored, "--out", plot_input)
import openpyxl as _x
pw = _x.load_workbook(plot_input)
p = pw["Plot"]
col = {c.value: c.column for c in p[1]}
by_scene = {p.cell(r, col["scene"]).value: r for r in range(2, p.max_row + 1)}
hand = {   # scene: {column: text}
    "1. Opening": dict(page="5"),
    "Scene after Opening": dict(page="7", cue="lights shift after the bow\nLQ 12: blue wash"),
    "2. Big Number": dict(page="9", cue="BAND: vamp starts"),
    "3. Duet": dict(page="14", cue='Ana: "...if only you knew"'),
    "Scene after Duet": dict(page="17"),
    "INTERMISSION": dict(page="20"),
    "4. Entr'acte": dict(page="21", cue="house to half"),
    "5. Finale": dict(page="30"),
    "6. Bows": dict(page="34", cue="last chord"),
}
for scene, vals in hand.items():
    for k, v in vals.items():
        p.cell(by_scene[scene], col[k]).value = v
pw.save(plot_input)
sys.path.insert(0, TOOLS)
from make_sheets import fix_rich_text
fix_rich_text(plot_input)
print("added pages / cues to", plot_input)

# 3b. the sound / projection cue list comes from a cue sheet (cues_import.py puts each cue in its scene by page)
cue_dir = os.path.join(SHOW, "cue sheets")
os.makedirs(cue_dir, exist_ok=True)
cue_sheet = os.path.join(cue_dir, "Example cue sheet.xlsx")
cw = _x.Workbook()
cs = cw.active
cs.title = "Cues"
cs.append(["Page", "Cue Number", "Act", "Cue", "Sound"])
for row in [(5, 1, 1, "Ana's first note", "Thunder"), (5, 1, 1, "Top of the number", "Projection: Castle walls"),
            (17, 2, 1, "Ben exits", "Door slam"), (20, 2, 1, "House lights up", "Projection: Intermission loop"),
            (30, 3, 2, "Final chord", "Bells")]:
    cs.append(list(row))
for c, w in zip("ABCDE", (6, 11, 5, 24, 30)):
    cs.column_dimensions[c].width = w
cw.save(cue_sheet)
run("cues_import.py", SHOW, cue_sheet, "--write")

# 4. the two spreadsheets, 5. the scene file
run("make_sheets.py", plot_input, "--no-keep")
run("mic_plot_to_clf.py", "build", os.path.join(SHOW, "Example - SCRIPT INPUT.xlsx"),
    "--out", os.path.join(SHOW, "output", "Example scenes.CLF"))
