"""
settings_io.py - read and write a show's show_settings.py as plain values (used by the app, gui.py).

The file stays an ordinary Python file that make_sheets.py reads, and you can still edit it by hand.
When the app saves, it writes only the settings that differ from default_settings.py.
"""
import copy, os, pprint, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import default_settings as D

NAMES = [k for k in vars(D) if k.isupper()]
APP_HEADER = "# Written by the Mic Plot app (gui.py). You can still edit it by hand: it's plain Python.\n"
BACKUP = "show_settings (hand-written).py"

# one line about each setting, written above it in the file
HELP = dict(
    OUTPUT_NAME='output files are "<OUTPUT_NAME> - SHOW.xlsx" and "<OUTPUT_NAME> - SCRIPT INPUT.xlsx"',
    FIRST_SCENE="QL scene number of the first scene row",
    TEMPLATE_FILE='show file new scenes are copied from (relative to this folder); "" = blank QL5 file',
    TEMPLATE_SCENE='"current" = that file\'s saved board state, or a stored scene number',
    TITLE_SHORTEN="(regex, replacement), applied in order; board titles are then cut to 16 characters",
    TITLE_MARKS="(when, symbol in the sheets, symbol on the board, meaning)",
    SHARED_NOTE="note shown when shared = Y",
    BOARD_KEY="(state, label, color, mic, meaning) - what each state looks like on the board",
    RECEIVERS="(channels, receiver name, slot names, signal type)",
    OTHER_CHANNELS="channels with a receiver but no plot column",
    CAST_LAYOUT='Cast & Mics tab: "by actor" or "by mic"',
    RUN_SHEETS='"changes" and/or "on now"',
    EXCEPT_LISTS='write "ALL ON except ..." when that\'s the shorter list',
    TEXT_COLOR="run sheet text colors (RRGGBB)",
    PLOT_COLORS="cell color of each state (RRGGBB): sheets and the app",
    MERGE_QLAB_CUES='run sheets: sound / projection cues as a tag on the GO cue ("+ SQ×2") instead of their own lines',
    MID_GROUPS='mics changing together mid-scene: "list", "except" or "both"',
    CUE_TYPES="(type, meaning, text color)",
    OFF_BOARD_CUES="cue types never put in the board's scene comment",
    QLAB_CUES="cue types run from QLab: their GO cue cell gets QLAB_FILL",
    QLAB_FILL="fill color for GO cue cells with a QLab cue",
    SCREEN_WIDTH="width of the sheet area at full screen, in pixels at 100%",
    LAYOUT="per tab: zoom %, then each column as (width in characters, font size)",
)


def defaults():
    return {k: copy.deepcopy(getattr(D, k)) for k in NAMES}


def run_file(path):
    """the settings a show_settings.py ends up with (defaults + what it sets). Raises ValueError on a problem."""
    env = defaults()
    if path and os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            src = f.read()
        try:
            exec(compile(src, path, "exec"), env)
        except Exception as e:
            raise ValueError(f"{type(e).__name__}: {e}")
        unknown = sorted(k for k in env if k.isupper() and k not in NAMES)
        if unknown:
            raise ValueError(f"unknown setting(s) {', '.join(unknown)} - typo?")
    return {k: env[k] for k in NAMES}


# ------------------------------------------------------------------ python values <-> JSON
def to_json(v):
    if isinstance(v, (set, frozenset)):
        return sorted(v)
    if isinstance(v, dict):
        return {str(k): to_json(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [to_json(x) for x in v]
    return v


def tup(x):
    return tuple(x) if isinstance(x, (list, tuple)) else x


def from_json(name, v):
    """turn a JSON value from the app back into the shape make_sheets.py expects"""
    if name in ("OFF_BOARD_CUES", "QLAB_CUES"):
        return set(v)
    if name == "OTHER_CHANNELS":
        return {int(k): str(x) for k, x in v.items()}
    if name == "RECEIVERS":
        return [(tuple(int(c) for c in chans), str(nm), [str(s) for s in slots], str(sig))
                for chans, nm, slots, sig in v]
    if name in ("TITLE_SHORTEN", "TITLE_MARKS", "BOARD_KEY", "CUE_TYPES"):
        return [tuple(x) for x in v]
    if name == "LAYOUT":
        out = {}
        for tab, t in v.items():
            d = {k: x for k, x in t.items() if k != "cols"}
            if "cols" in t:
                d["cols"] = {c: tuple(w) for c, w in t["cols"].items()}
            out[tab] = d
        return out
    if name in ("FIRST_SCENE", "SCREEN_WIDTH"):
        return int(v)
    if name == "TEMPLATE_SCENE":
        return int(v) if str(v).strip().isdigit() else str(v)
    return v


def read(path):
    """what the app shows: every setting's value, the defaults, and which ones this show sets"""
    d = defaults()
    hand = False
    if path and os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            text = f.read()
        hand = not text.startswith(APP_HEADER) and bool(text.strip())
    else:
        text = ""
    vals = run_file(path)
    return dict(values=to_json(vals), defaults=to_json(d),
                changed=[k for k in NAMES if vals[k] != d[k]], hand_written=hand, text=text)


def render(vals):
    """show_settings.py text holding only what differs from the defaults"""
    d = defaults()
    out = [APP_HEADER, "# Only settings that differ from default_settings.py are here. Guide: docs/SETTINGS.md\n"]
    for k in NAMES:
        if k in vals and vals[k] != d[k]:
            body = pprint.pformat(vals[k], width=110, sort_dicts=False)
            out.append(f"\n# {HELP.get(k, '')}\n{k} = {body}\n")
    return "".join(out)


def write(path, json_values):
    """save from the app. Checks the result loads to the same values before replacing the file."""
    vals = defaults()
    for k, v in json_values.items():
        if k not in NAMES:
            raise ValueError(f"unknown setting {k}")
        vals[k] = from_json(k, v)
    text = render(vals)
    tmp = path + ".checking"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    try:
        back = run_file(tmp)
    finally:
        os.remove(tmp)
    if back != vals:
        raise ValueError("the settings didn't read back the same - not saved")
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            old = f.read()
        if old.strip() and not old.startswith(APP_HEADER):       # keep the hand-written file once
            bak = os.path.join(os.path.dirname(path), BACKUP)
            if not os.path.exists(bak):
                with open(bak, "w", encoding="utf-8") as f:
                    f.write(old)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    return text
