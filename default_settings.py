"""
default_settings.py - every setting make_sheets.py uses, with its default.

DON'T edit this file for one show. Put the settings that are different for a show in that show's
show_settings.py (in the same folder as its PLOT INPUT sheet). Anything a show doesn't set comes from here.
See docs/SETTINGS.md for the full guide with examples.

Colors are 6-digit hex (RRGGBB) without '#'. Board text must be plain keyboard characters.
"""

# ------------------------------------------------------------------ files and numbering
OUTPUT_NAME = "Mic Plot"   # output files are "<OUTPUT_NAME> - SHOW.xlsx" and "<OUTPUT_NAME> - SCRIPT INPUT.xlsx"
FIRST_SCENE = 100          # QL scene number of the first scene row (written to SCRIPT INPUT > Settings)
# New scenes are copied from this show file (relative to the show folder). Save one from your board, e.g.
# "board files/board.CLF". "" = the blank QL5 file in templates/ (factory-default board settings).
TEMPLATE_FILE = ""
TEMPLATE_SCENE = "current"  # "current" = that file's saved board state, or a stored scene number

# ------------------------------------------------------------------ scene titles on the board (16 characters)
# (regex, replacement), applied in order. Board titles are cut to 16 characters after this.
TITLE_SHORTEN = [(r"^Scene after ", "Aft "), (r"^Dialogue after ", "Dlg "), (r"^Line before ", "Bef "),
                 (r" Ensemble$", " Ens"), (r"(\d+)\. ", r"\1 ")]

# Symbols in front of the scene name, on every tab and on the board: (when, symbol in the sheets, symbol on
# the board, meaning). when = a cue type (see CUE_TYPES), "shared" (shared = Y), "switch" (a mic switch
# happens in the scene) or "early" (a note that changes after the early shows). Board symbols must be plain
# keyboard characters ("" = none) and count toward the 16-character title. The same board symbol twice is
# only written once. Order here = order in front of the name.
TITLE_MARKS = [("SQ", "♬", "~", "has a sound cue"),
               ("PQ", "▣", "~", "has a projection cue"),
               ("shared", "◆", "", "shared-lead / ensemble number (bold in the plot)")]
SHARED_NOTE = "◆ shared-lead / ensemble number (bold in the plot)"   # note shown when shared = Y

# ------------------------------------------------------------------ what each state looks like on the board
# (state, label, color, mic, meaning). Label: "Name" is replaced by the person's name (8 characters on the
# board). Colors: Blue, Orange, Yellow, Purple, Cyan, Magenta, Red, Green, Off. This is the default Mapping
# tab of the SCRIPT INPUT sheet and the key in the SHOW sheet.
BOARD_KEY = [("LEAD", "^Name", "Blue", "on", "lead/solo: main singer/talker (bold in the plot)"),
             ("LINE", "*Name", "Purple", "on", "one line only"),
             ("ON", "Name", "Green", "on", "mic on"),
             ("OFF", "Name", "Yellow", "off", "onstage, mic off"),
             ("SWITCH", ">Name", "Red", "off", "mic pack moving: name = who gets it next"),
             ("OUT", "Name", "Off", "off", "offstage (dark color)"),
             ("ON-OFF", "-Name", "Purple", "on", "starts on, goes OFF during the scene"),
             ("OFF-ON", "+Name", "Purple", "off", "starts off, goes ON during the scene"),
             ("ON-OFF-ON", "!Name", "Purple", "on", "starts on, goes off and on again (or more)"),
             ("OFF-ON-OFF", "!Name", "Purple", "off", "starts off, goes on and off again (or more)")]

# ------------------------------------------------------------------ mics and receivers
# Where each transmitter's receiver is. Transmitter number = board channel.
# Each entry: (channels, receiver name, slot names in the same order, signal type).
# Empty list = no Receivers tab and no Receiver column on Cast & Mics. Example:
#   RECEIVERS = [((1, 2, 3, 4), "Rack ULXD4Q", ["mic 1", "mic 2", "mic 3", "mic 4"], "Dante"),
#                ((5, 6), "Old receiver", ["left", "right"], "Analog")]
RECEIVERS = []
OTHER_CHANNELS = {}        # channels with a receiver but no plot column, e.g. {16: "GOD mic"}
CAST_LAYOUT = "by actor"   # Cast & Mics tab: "by actor" (one block per actor, mic changes in order)
                           # or "by mic" (one row per pack)

# ------------------------------------------------------------------ run sheets
# "changes" = Mics UP / Mics DOWN (what to push this cue); "on now" = every mic that's on, plus who's
# onstage with the mic off (↑ = just came up, ↓ = just went down). List one or both (each is its own tab).
RUN_SHEETS = ["changes", "on now"]
# Short form, per run sheet: when it's the shorter list, write it the other way round.
#   changes: "ALL ON except Ch9 Sam" / "ALL OFF except Ch2 Ana" instead of listing every mic going up / down
#   on now:  "ALL ON except Ch9 Sam (↑ 14 just up)" and "ALL OTHERS OFF (↓ 14 just down)" next to a short ON list
EXCEPT_LISTS = {"changes": True, "on now": True}
# Several mics changing together mid-scene (same state and same "when"), e.g. everyone going off at once:
#   "list" = "↘ mics go off: Ch1 Ana, Ch2 Ben ..."   "except" = "↘ mics go off: ALL OFF except Ch3 Cara"   "both" = the list, then the other way in ( )
MID_GROUPS = "both"
# Sound / projection (QLab) cues in the run sheets' GO cue column: False = each on its own line;
# True = not listed, the GO cue gets a tag instead: "+ SQ", "+ SQ×2, PQ" (they happen around / during it).
# Scenes with no GO cue still list them. The PLOT INPUT and the Cues tab always keep every cue.
MERGE_QLAB_CUES = False
# Cell colors of each state in the sheets (SHOW sheet, PLOT INPUT) and in the app (mic grid, Show mode, the
# channel strips). On / off / switch during the scene use LINE's color.
PLOT_COLORS = dict(ON="D9EAD3", LEAD="C9DAF8", LINE="D9D2E9", OFF="FFF2CC", SWITCH="F4CCCC")
TEXT_COLOR = dict(ON="1E7B34", LEAD="1F4FBF", LINE="7030A0", SWITCH="C0392B", DOWN="B00020", OFF="8A6D00",
                  other="777777")

# ------------------------------------------------------------------ cues
# (type, meaning, text color). A cue is that type when it starts with it: "SQ12: Gong", "PQ 3: Moon", "FADE: ..."
# Cues can be typed in the cue column with their type in front, or each type can have its own PLOT INPUT
# column named after it in lower case (sq, pq, lq, band). Both, either or neither is fine.
CUE_TYPES = [("SQ", "sound / QLab", "C55A11"), ("LQ", "lights", "8A6D00"), ("PQ", "projection", "0B7A75"),
             ("FADE", "fade", "666666"), ("BAND", "pit band", "5B3A8C")]
OFF_BOARD_CUES = {"SQ", "PQ"}   # cue types never put in the board's scene comment (they're run separately)
QLAB_CUES = {"SQ", "PQ"}        # cue types run from QLab: their GO cue cell gets QLAB_FILL
QLAB_FILL = "FCE5CD"            # light orange

# ------------------------------------------------------------------ screen layout
# Width of the sheet area at full screen, in pixels at 100% (14" MacBook Pro: about 1450). A tab whose
# columns don't fit at its zoom is zoomed out until they do (most useful for the Mic Grid with many channels).
SCREEN_WIDTH = 1450
# Per tab: zoom %, then each column as (width in characters at 11 pt, font size).
# Run sheets: big where you look mid-cue (QL, GO cue, mics, switches), small for reference (Pg, leads, notes).
# Widths you drag by hand in Excel are lost on the next run, so change them here.
LAYOUT = {
    "changes": dict(zoom=110, cols=dict(QL=(7, 18), Pg=(4, 9), scene=(24, 15), cue=(28, 14), up=(29, 14),
                                        down=(29, 14), switches=(17, 12), leads=(22, 10), notes=(18, 9))),
    "on now": dict(zoom=110, cols=dict(QL=(7, 18), Pg=(4, 9), scene=(24, 15), cue=(26, 14), on=(40, 14),
                                       off=(22, 12), switches=(17, 12), leads=(20, 10), notes=(16, 9))),
    "grid": dict(zoom=110, cols=dict(QL=(5, 11), scene=(20, 11), ch=(9, 10))),
    "cast": dict(zoom=120, cols=dict(actor=(18, 12), character=(14, 11), mic=(8, 14), ch=(12, 11),
                                     when=(60, 11), also=(14, 10), receiver=(28, 10))),
    "receivers": dict(zoom=140, cols=dict(tx=(11, 14), receiver=(15, 11), slot=(13, 11), signal=(8, 10),
                                          plot=(12, 11), who=(44, 11))),
    "legend": dict(zoom=120, cols=dict(text=(120, 11))),
    "switches": dict(zoom=160, cols=dict(QL=(6, 12), during=(28, 11), ch=(8, 12), frm=(12, 11), to=(12, 12))),
    "assignments": dict(zoom=130, cols=dict(ch=(16, 11), who=(140, 11))),
    "other": dict(zoom=100),
}
