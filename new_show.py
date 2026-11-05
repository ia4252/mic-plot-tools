#!/usr/bin/env python3
"""
new_show.py - start a new show folder: shows/<name>/ with a show_settings.py to fill in and a blank
PLOT INPUT sheet with one column per board channel.

    python3 new_show.py "Into the Woods" --channels 1-16
    python3 new_show.py "Annie" --channels 1-15,17,18 --mic-numbers 17:16,18:17

--channels      the board channels your mic plot uses (ranges and commas). Channels you leave out are never
                touched by the scripts (a GOD mic, band inputs ...).
--mic-numbers   board channel:mic pack, only where they're different (ch 17 carries mic pack 16 -> 17:16).

If you already have a color-coded mic plot, you can skip the blank sheet and draft the PLOT INPUT from it
instead (plot_to_input.py). See README.md > Starting a new show.
"""
import argparse, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from plot_to_input import write_plot_input

SETTINGS_TEMPLATE = '''# {name} - settings that differ from default_settings.py.
# Anything not set here uses the default. Full list and examples: docs/SETTINGS.md

OUTPUT_NAME = "{name} Mic Plot"     # -> "{name} Mic Plot - SHOW.xlsx" and "... - SCRIPT INPUT.xlsx"
FIRST_SCENE = 100                   # QL scene number of the first scene

# A show file saved from your board (File > Save As in QL Editor, synced from the board), so new scenes copy
# your real board settings. Put it in this folder, e.g. "board files/board.CLF". "" = factory-default blank file.
TEMPLATE_FILE = ""

# Where each transmitter's receiver is (transmitter number = board channel). Remove the # to use it.
# RECEIVERS = [((1, 2, 3, 4), "Rack ULXD4Q", ["mic 1", "mic 2", "mic 3", "mic 4"], "Dante"),
#              ((5, 6), "Old receiver", ["left", "right"], "Analog")]
# OTHER_CHANNELS = {{16: "GOD mic (not in the plot)"}}

# Board scene titles are 16 characters. Add show-specific shortenings to the defaults, e.g.:
# TITLE_SHORTEN = TITLE_SHORTEN + [(r"^Reprise: ", "Rep ")]
'''


def channel_list(text):
    out = []
    for part in text.split(","):
        a, _, b = part.strip().partition("-")
        out += list(range(int(a), int(b or a) + 1))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("name")
    ap.add_argument("--channels", required=True, help="e.g. 1-16 or 1-15,17,18")
    ap.add_argument("--mic-numbers", default="", help="board ch:mic pack where different, e.g. 17:16,18:17")
    ap.add_argument("--folder", help="where to make it (default: shows/<name> next to this script)")
    a = ap.parse_args()

    folder = a.folder or os.path.join(HERE, "shows", a.name)
    if os.path.exists(folder) and os.listdir(folder):
        sys.exit(f"{folder} already exists and isn't empty - pick another name or folder")
    board = channel_list(a.channels)
    mic_no = dict(tuple(map(int, p.split(":"))) for p in a.mic_numbers.split(",") if p.strip())
    os.makedirs(os.path.join(folder, "board files"), exist_ok=True)
    os.makedirs(os.path.join(folder, "output"), exist_ok=True)
    with open(os.path.join(folder, "show_settings.py"), "w", encoding="utf-8") as f:
        f.write(SETTINGS_TEMPLATE.format(name=a.name))
    plot = os.path.join(folder, f"{a.name} - PLOT INPUT.xlsx")
    write_plot_input(plot, [], board, mic_no)
    print(f"made {folder}\n  show_settings.py      fill in what's different for this show"
          f"\n  {os.path.basename(plot)}   one row per scene (see its 'How to fill this in' tab)"
          f"\n  board files/          put a show file saved from your board here (optional)"
          f"\nthen: python3 make_sheets.py \"{plot}\"")


if __name__ == "__main__":
    main()
