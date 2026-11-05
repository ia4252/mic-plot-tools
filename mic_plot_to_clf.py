#!/usr/bin/env python3
"""
mic_plot_to_clf.py - turn a mic-plot spreadsheet into scenes in a Yamaha CL/QL show file (.CLF)

Commands
  build    sheet.xlsx [--base BASE.CLF] --out OUT.CLF [options]  write scenes (into a copy of BASE, if given)
  inspect  FILE.CLF [--scene N] [--channels 1-18]               show stored scenes: on/off, label, color, icon
  diff     A.CLF B.CLF                                          list bytes that differ between two files
  learn-icons SHOW.CLF InName.csv                               learn icon names (see docs/BOARD.md)
  csv      sheet.xlsx --template InName.csv --out OUT.csv [--scene N]
           fill QL Editor's channel-name CSV (board-wide labels/colors/icons, not per scene)

Build options (all override the spreadsheet's Settings tab)
  --mutes/--names/--colors/--icons/--titles/--comments  set|keep|check|fill
        fill  = (default) write it into new scenes (empty slot in the base file); in scenes the base
                file already has, don't overwrite, just list the differences
        set   = always write it (and list what it overwrote)
        check = never write it, just list differences vs the base file
        keep  = never touch it
  Only scenes first..last of this run are ever written. Every other scene in the base file is copied as-is.
  Differences are only listed for what the sheet manages (mic on/off, label, color, icon of the managed
  channels, scene title/comment, Focus). DCAs, other channels, EQ, faders etc. are never compared or changed.
  --existing merge|replace|skip     what to do when the base file already has a scene in that slot
  --first-scene N  --step N         scene numbering
  --template-file FILE.CLF          file that new scenes are copied from (default: the base file, or the blank file)
  --template-scene current|N        which scene of it: current = the board state saved in a full show file,
                                    N = stored scene N. Everything a scene doesn't recall (Focus) comes from here,
                                    so use your own board file to make sure the unused data is your real settings.
  --base is optional: without it the scenes are built from templates/QL5 blank scene file.CLF
        and the output holds only those scenes (for loading into the board's internal memory).
  --only-built                      with --base: still drop every scene this run didn't write
  --focus auto|none|N               auto = Focus on the managed channels, for the parameters this run sets
                                    N    = copy Focus from stored scene N (of --focus-file or the base)
  --focus-params auto|ON,Name       which parameters auto Focus recalls (auto: from mutes/names/colors/icons)
  --report differences.csv          where to write the differences list (default: next to --out)

The .CLF layout comes from OpenMixTools (Christian Guessmer), checked against QL Editor 5.8.1 files.
It is NOT an official Yamaha format, so spot-check results in QL Editor before loading the console.
"""
import argparse, csv, json, os, re, struct, sys, unicodedata

try:
    import openpyxl
except ImportError:
    sys.exit("needs openpyxl:  pip3 install openpyxl")

HERE = os.path.dirname(os.path.abspath(__file__))
OFFSETS_FILE = os.path.join(HERE, "clf_offsets.json")

# byte offsets inside one scene chunk (CL V1.7+/QL layout, checked against a QL Editor 5.8.1 file)
DEFAULT_OFFSETS = {
    "scene_title": 28, "scene_title_len": 16,
    "scene_comment": 84, "scene_comment_len": 32,
    "ch_on": 2410,                      # bit field, 1 bit per channel, LSB first, 1 = ON
    "ch_name": 29268, "ch_slots": 96,   # names: chars 1-4 in block 1, chars 5-8 in block 2
    "icon": 30036,                      # 1 byte per channel (not written by this script)
    "color": 30132,                     # 1 byte per channel
    # all 9 confirmed with a QL Editor 5.8.1 test file
    "color_values": {"Blue": 0, "Orange": 1, "Yellow": 2, "Purple": 3, "Cyan": 4,
                     "Magenta": 5, "Red": 6, "Green": 7, "Off": 8},
    "icon_values": {"Dynamic": 22},     # more are learned with the learn-icons command
    # Focus (which channels/parameters a scene recalls). Found by comparing two scenes that differ only
    # in Focus: [start, end) byte ranges, copied as-is from the --focus-from-scene scene.
    "focus_ranges": [[128, 712], [32683, 32685], [34715, 34716], [38310, 38312], [38827, 38830]],
    "focus_channels": 141,              # 12-byte bit field: which input channels are in Focus
    "focus_ch_params": 156,             # 4 bytes per input channel: which parameters (1 = all)
    # input-channel Focus parameters (from a QL Editor 5.8.1 test: one parameter per channel)
    "focus_param_bits": {"ALL": 0x1, "EQ": 0x2, "Dynamics 1": 0x4, "Dynamics 2": 0x8, "Fader": 0x10,
                         "ON": 0x20, "Mix Send": 0x40, "Mix On": 0x80, "Matrix Send": 0x100,
                         "Matrix On": 0x200, "HA": 0x800, "Digital Gain": 0x1000, "Input Patch": 0x2000,
                         "Insert": 0x4000, "Insert Patch": 0x8000, "Direct Out": 0x10000, "HPF": 0x40000,
                         "Delay": 0x80000, "To ST": 0x100000, "Mono": 0x200000, "Name": 0x400000},
    # DCA Assign and Mute Assign aren't in this field; they're stored somewhere not found yet
}
QL_COLORS = ["Blue", "Orange", "Yellow", "Purple", "Cyan", "Magenta", "Red", "Green", "Off"]
SCENE_SECTION = 16
INITIAL_ID = 0xFFFE
MODES = ("set", "keep", "check", "fill")
PARAMS = ("mutes", "names", "colors", "icons", "titles", "comments")


def load_offsets():
    o = dict(DEFAULT_OFFSETS)
    if os.path.exists(OFFSETS_FILE):
        with open(OFFSETS_FILE) as f:
            o.update(json.load(f))
    return o


# ---------------------------------------------------------------- CLF file
class Chunk:
    def __init__(self, raw):
        self.raw = bytearray(raw)

    @property
    def kind(self):
        return self.raw[0]

    @property
    def size(self):
        return struct.unpack(">I", self.raw[4:8])[0]

    def fix_checksum(self):
        """Scene chunks: main block = 8 hdr + ff6c header + mainlen; last 4 bytes are the checksum."""
        if self.size == 0:
            return
        if self.raw[8:10] == b"\xff\x6c":
            ff, main = self.raw[12], self.raw[24] | (self.raw[25] << 8)
            start, end = ff + 8, ff + 8 + main
        else:
            start, end = 8, 8 + self.size
        words = struct.unpack(">%dI" % ((end - 4 - start) // 4), bytes(self.raw[start:end - 4]))
        cs = 0xFFFFFFFF - (sum(words) % 2 ** 32)
        self.raw[end - 4:end] = struct.pack(">I", cs)

    def checksum_ok(self):
        before = bytes(self.raw)
        self.fix_checksum()
        ok = bytes(self.raw) == before
        self.raw = bytearray(before)
        return ok


class CLF:
    def __init__(self, path):
        data = open(path, "rb").read()
        self.lead = data.find(b"\x01\0\0\0\0\0\0\x28")
        if self.lead != 0:
            raise ValueError(f"{path}: doesn't look like a CL/QL .CLF file")
        self.model = data[8:14]
        if self.model[:2] != b"\x01\x70":
            print(f"warning: unrecognised file version {self.model.hex()} - offsets may be wrong", file=sys.stderr)
        self.chunks, pos = [], 0
        while pos < len(data):
            size = struct.unpack(">I", data[pos + 4:pos + 8])[0]
            self.chunks.append(Chunk(data[pos:pos + size + 8]))
            pos += size + 8
        self._index()
        self._check_maps()

    def _positions(self):
        pos, out = 0, []
        for c in self.chunks:
            out.append(pos)
            pos += len(c.raw)
        return out

    def _index(self):
        # sections: a type-1 chunk (raw[10] = section id) followed by a type-2 map and its items
        self.sections = {}
        # a scene-only file (scene list saved on its own) starts straight with the scene section
        self.scene_file = self.chunks[0].raw[10] == SCENE_SECTION
        if self.scene_file:
            count = struct.unpack(">H", self.chunks[0].raw[12:14])[0]
            self.sections[SCENE_SECTION] = (0, count)
            self.scene_map, self.scene_first, self.scene_count = 1, 2, count
            return
        for i, c in enumerate(self.chunks):
            if i > 0 and c.kind == 1 and len(c.raw) >= 16:
                count = struct.unpack(">H", c.raw[12:14])[0]
                self.sections[c.raw[10]] = (i, count)
        if SCENE_SECTION not in self.sections:
            raise ValueError("no scene section found")
        hi, count = self.sections[SCENE_SECTION]
        self.scene_map = hi + 1
        self.scene_first = hi + 2
        self.scene_count = count  # includes the trailing "current state" item

    def _map_entries(self, idx):
        m = self.chunks[idx].raw
        return [(struct.unpack(">H", m[8 + 8 * k:10 + 8 * k])[0],
                 struct.unpack(">I", m[12 + 8 * k:16 + 8 * k])[0]) for k in range((len(m) - 8) // 8)]

    def _check_maps(self):
        pos = self._positions()
        top = {} if self.scene_file else {e[0]: e[1] for e in self._map_entries(1)}
        for sid, (hi, count) in self.sections.items():
            if sid in top and top[sid] != pos[hi]:
                raise ValueError(f"directory mismatch for section {sid}")
            for k, (_id, off) in enumerate(self._map_entries(hi + 1)):
                if off != pos[hi + 2 + k]:
                    raise ValueError(f"map mismatch in section {sid} item {k}")

    def _rewrite_maps(self):
        pos = self._positions()
        top = self.chunks[1].raw if not self.scene_file else b""
        for k in range((len(top) - 8) // 8):
            sid = struct.unpack(">H", top[8 + 8 * k:10 + 8 * k])[0]
            if sid in self.sections:
                top[12 + 8 * k:16 + 8 * k] = struct.pack(">I", pos[self.sections[sid][0]])
        for sid, (hi, count) in self.sections.items():
            m = self.chunks[hi + 1].raw
            for k in range((len(m) - 8) // 8):
                m[12 + 8 * k:16 + 8 * k] = struct.pack(">I", pos[hi + 2 + k])

    def save(self, path):
        self._rewrite_maps()
        with open(path, "wb") as f:
            for c in self.chunks:
                f.write(c.raw)

    # ---- scenes
    def scene(self, n):
        """n = 1..300; None if the slot is empty."""
        c = self.chunks[self.scene_first + n - 1]
        return c if c.size else None

    def current(self):
        """The console's current state (full show files only)."""
        return None if self.scene_file else self.chunks[self.scene_first + self.scene_count - 1]

    def max_scene(self):
        return self.scene_count if self.scene_file else self.scene_count - 1

    def stored_scenes(self):
        return [n for n in range(1, self.max_scene() + 1) if self.scene(n)]

    def put_scene(self, n, chunk):
        self.chunks[self.scene_first + n - 1] = chunk


# ---------------------------------------------------------------- scene byte helpers
def get_str(c, off, ln):
    return bytes(c.raw[off:off + ln]).split(b"\0")[0].decode("latin-1").rstrip()


def to_ascii(s):
    s = unicodedata.normalize("NFKD", s.replace("\u2019", "'").replace("\u2018", "'")
                              .replace("\u201c", '"').replace("\u201d", '"').replace("\u2192", ">"))
    return s.encode("ascii", "ignore")


def set_str(c, off, ln, s):
    b = to_ascii(s)[:ln].ljust(ln, b" ")
    c.raw[off:off + ln] = b


def get_on(c, o, ch):
    return bool(c.raw[o["ch_on"] + (ch - 1) // 8] & (1 << ((ch - 1) % 8)))


def set_on(c, o, ch, on):
    i, bit = o["ch_on"] + (ch - 1) // 8, 1 << ((ch - 1) % 8)
    c.raw[i] = (c.raw[i] | bit) if on else (c.raw[i] & ~bit)


def get_name(c, o, ch):
    a = o["ch_name"] + 4 * (ch - 1)
    b = a + 4 * o["ch_slots"]
    return bytes(c.raw[a:a + 4] + c.raw[b:b + 4]).split(b"\0")[0].decode("latin-1").rstrip()


def set_name(c, o, ch, name):
    raw = to_ascii(name)[:8].ljust(8, b"\0")
    a = o["ch_name"] + 4 * (ch - 1)
    b = a + 4 * o["ch_slots"]
    c.raw[a:a + 4], c.raw[b:b + 4] = raw[:4], raw[4:]


def get_color(c, o, ch):
    v = c.raw[o["color"] + ch - 1]
    return next((k for k, x in o["color_values"].items() if x == v), str(v))


def set_color(c, o, ch, color):
    c.raw[o["color"] + ch - 1] = o["color_values"][color]


# ---------------------------------------------------------------- spreadsheet
DEFAULT_MAPPING = {
    "ON": dict(mic="on", label="{name}", color="Green", icon="keep"),
    "OFF": dict(mic="off", label="{name}", color="Yellow", icon="keep"),
    "OUT": dict(mic="off", label="{name}", color="Off", icon="keep"),
    "SWITCH": dict(mic="off", label=">{name}", color="Magenta", icon="keep"),
    "LINE": dict(mic="on", label="*{name}", color="Purple", icon="keep"),
    "LEAD": dict(mic="on", label="^{name}", color="Blue", icon="keep"),
    "ON-OFF": dict(mic="on", label="-{name}", color="Purple", icon="keep"),
    "OFF-ON": dict(mic="off", label="+{name}", color="Purple", icon="keep"),
    "ON-OFF-ON": dict(mic="on", label="!{name}", color="Purple", icon="keep"),
    "OFF-ON-OFF": dict(mic="off", label="!{name}", color="Purple", icon="keep"),
}
ALIASES = {"SW": "SWITCH"}


def cellstr(v):
    return str(v).strip() if v is not None else ""


def read_grid(ws):
    """scene-number -> {ch: text} for a sheet with 'scene' and 'chN' columns."""
    head = [cellstr(h).lower() for h in next(ws.iter_rows(max_row=1, values_only=True))]
    chcols = {i: int(h[2:]) for i, h in enumerate(head) if h.startswith("ch") and h[2:].isdigit()}
    out = {}
    for row in ws.iter_rows(min_row=2, values_only=True):
        if row[0] is None:
            continue
        out[cellstr(row[0])] = {ch: cellstr(row[i]) for i, ch in chcols.items() if cellstr(row[i])}
    return head, chcols, out


def read_sheet(path):
    wb = openpyxl.load_workbook(path, data_only=True)
    settings = {}
    if "Settings" in wb.sheetnames:
        for k, v, *_ in wb["Settings"].iter_rows(min_row=2, values_only=True):
            if k:
                settings[cellstr(k)] = v
    mapping = {k: dict(v) for k, v in DEFAULT_MAPPING.items()}
    if "Mapping" in wb.sheetnames:
        for row in wb["Mapping"].iter_rows(min_row=2, values_only=True):
            if row and row[0] and len(row) >= 6 and cellstr(row[2]):   # skip the help text rows
                mapping[cellstr(row[0]).upper()] = dict(mic=cellstr(row[2]).lower(), label=cellstr(row[3]),
                                                       color=cellstr(row[4]), icon=cellstr(row[5]))
    people = {}
    if "People" in wb.sheetnames:
        for row in wb["People"].iter_rows(min_row=2, values_only=True):
            if row and row[0]:
                people[cellstr(row[0])] = dict(color=cellstr(row[1]), icon=cellstr(row[2]))
    channels = {}
    if "Channels" in wb.sheetnames:
        for row in wb["Channels"].iter_rows(min_row=2, values_only=True):
            if row and isinstance(row[0], (int, float)):
                channels[int(row[0])] = dict(managed=cellstr(row[1] or "Y").upper().startswith("Y"),
                                             color=cellstr(row[2]), icon=cellstr(row[3]))
    overrides = {}
    for what in ("mic", "color", "icon", "label"):
        name = f"Override - {what.capitalize()}"
        if name in wb.sheetnames:
            overrides[what] = read_grid(wb[name])[2]
    ws = wb["Scenes"]
    head = [cellstr(h).lower() for h in next(ws.iter_rows(max_row=1, values_only=True))]
    chcols = {i: int(h[2:]) for i, h in enumerate(head) if h.startswith("ch") and h[2:].isdigit()}
    col = {h: i for i, h in enumerate(head)}
    scenes = []
    for row in ws.iter_rows(min_row=2, values_only=True):
        if row[col["scene"]] is None and not row[col["title"]]:
            continue
        cells = {}
        for i, ch in chcols.items():
            state, _, name = cellstr(row[i]).partition(" ")
            state = ALIASES.get(state.upper(), state.upper()) or "OUT"
            if state not in mapping:
                raise ValueError(f"scene {row[col['scene']]}, ch{ch}: state '{state}' isn't in the Mapping tab")
            cells[ch] = (state, name.strip())
        flag = lambda k: (cellstr(row[col[k]]).upper()[:1] if k in col else "")
        scenes.append(dict(key=cellstr(row[col["scene"]]), title=cellstr(row[col["title"]]),
                           comment=cellstr(row[col["comment"]]) if "comment" in col else "",
                           flags={p: flag(f"set_{p}") for p in ("mutes", "names", "colors", "icons")},
                           cells=cells))
    return dict(settings=settings, mapping=mapping, people=people, channels=channels,
                overrides=overrides, scenes=scenes)


def resolve(sheet, scene, ch, state, name):
    """What the sheet wants for one channel in one scene: dict mic/label/color/icon (None = leave alone)."""
    m = sheet["mapping"][state]
    out = {}
    for what in ("mic", "label", "color", "icon"):
        v = sheet["overrides"].get(what, {}).get(scene["key"], {}).get(ch) or m.get(what, "")
        lv = v.lower()
        if lv in ("", "keep"):
            out[what] = None
        elif what == "mic":
            out[what] = lv in ("on", "y", "yes", "1")
        elif what == "label":
            out[what] = v.replace("{name}", name)[:8] if (name or "{name}" not in v) else None
        elif lv == "person":
            out[what] = sheet["people"].get(name, {}).get(what) or None
        elif lv == "channel":
            out[what] = sheet["channels"].get(ch, {}).get(what) or None
        else:
            out[what] = v
    return out


def color_value(o, v):
    for k, x in o["color_values"].items():
        if k.lower() == v.lower():
            return x
    raise ValueError(f"unknown color '{v}' (use {', '.join(o['color_values'])})")


def icon_value(o, v):
    if v.startswith("#"):
        return int(v[1:])
    for k, x in o.get("icon_values", {}).items():
        if k.lower() == v.lower():
            return x
    raise ValueError(f"unknown icon '{v}': use #number, or teach names with the learn-icons command "
                     f"(known: {', '.join(o.get('icon_values', {})) or 'none'})")


def get_icon(c, o, ch):
    v = c.raw[o["icon"] + ch - 1]
    return next((k for k, x in o.get("icon_values", {}).items() if x == v), f"#{v}")


# ---------------------------------------------------------------- focus
BLANK_TEMPLATE = os.path.join(HERE, "templates", "QL5 blank scene file.CLF")
FOCUS_BASE = os.path.join(HERE, "templates", "focus base.CLF")   # scene 1: Focus with every other block off


def make_focus(o, setting, params, mode, channels, sheet, clf, focus_file):
    """Returns a Chunk whose focus_ranges get copied into every scene written, or None."""
    if setting in ("none", "off", "no"):
        return None
    if setting.isdigit():
        src = CLF(focus_file) if focus_file else clf
        c = src.scene(int(setting))
        if c is None:
            sys.exit(f"focus: no stored scene {setting} in {focus_file or 'the base file'}")
        print(f"Focus copied from scene {setting} '{get_str(c, o['scene_title'], o['scene_title_len'])}'")
        return c
    # auto: managed channels only, parameters from what this run writes
    if params.lower() == "auto":
        wanted = []
        if mode["mutes"] != "keep":
            wanted.append("ON")
        if any(mode[p] != "keep" for p in ("names", "colors", "icons")):
            wanted.append("Name")
    else:
        wanted = [x.strip() for x in params.split(",") if x.strip()]
    norm = lambda s: s.lower().replace(" ", "").replace("_", "")
    bits = {norm(k): v for k, v in o["focus_param_bits"].items()}
    bits["chon"] = bits["on"]
    known = [w for w in wanted if norm(w) in bits]
    for w in wanted:
        if norm(w) not in bits:
            print(f"WARNING: Focus bit for '{w}' isn't known yet, so it's left out of Focus "
                  f"(known: {', '.join(o['focus_param_bits'])}). See docs/BOARD.md > Focus.")
    if not known:
        sys.exit("focus auto: no known parameters to focus on - set focus to none or a scene number")
    mask = 0
    for w in known:
        mask |= bits[norm(w)]
    c = Chunk(CLF(FOCUS_BASE).scene(1).raw)
    chs = [ch for ch in sorted({ch for s in sheet["scenes"] for ch in s["cells"]})
           if channels.get(ch, {"managed": True})["managed"]]
    bm = bytearray(c.raw[o["focus_channels"]:o["focus_channels"] + 12])
    bm[0:8] = bytes(8)   # channels 1-64; slots past 64 keep what QL Editor wrote in the template
    for ch in chs:
        bm[(ch - 1) // 8] |= 1 << ((ch - 1) % 8)
    c.raw[o["focus_channels"]:o["focus_channels"] + 12] = bm
    for ch in range(1, 97):
        p = o["focus_ch_params"] + 4 * (ch - 1)
        c.raw[p:p + 4] = struct.pack(">I", mask if ch in chs else 1)
    print(f"Focus (auto): channels {','.join(map(str, chs))}; parameters {', '.join(known)}")
    return c


# ---------------------------------------------------------------- build
def build(a):
    o = load_offsets()
    sheet = read_sheet(a.sheet)
    settings, channels = sheet["settings"], sheet["channels"]
    existing = str(a.existing or settings.get("existing_scenes") or "merge").lower()
    mode = {p: str(getattr(a, p) or settings.get(p) or ("keep" if p == "icons" else "fill")).lower() for p in PARAMS}
    for p, m in mode.items():
        if m not in MODES:
            sys.exit(f"{p}: mode must be one of {MODES}")
    focus_setting = str(a.focus or settings.get("focus") or "auto").strip().lower()
    focus_params = str(a.focus_params or settings.get("focus_params") or "auto").strip()
    first = int(a.first_scene or settings.get("first_scene_number") or 1)
    step = int(a.step or settings.get("scene_step") or 1)

    only_built = a.only_built or not a.base
    clf = CLF(a.base or BLANK_TEMPLATE)
    if not a.base:
        print("no --base: starting from the blank QL5 scene file; output holds only the scenes built here")
    # new scenes start as a copy of the template: the console's current state, or a stored scene
    tfile = str(a.template_file or settings.get("template_file") or "").strip()
    tscene = str(a.template_scene or settings.get("template_scene") or "current").strip().lower()
    if tfile and not os.path.isabs(tfile) and not os.path.exists(tfile):   # relative to the sheet's folder
        tfile = os.path.join(os.path.dirname(os.path.abspath(a.sheet)), tfile)
    tclf = CLF(tfile) if tfile else clf
    tname = tfile or (a.base or "the blank file")
    if tscene.endswith(".0"):
        tscene = tscene[:-2]
    if tscene.isdigit():
        proto = tclf.scene(int(tscene))
        if proto is None:
            sys.exit(f"template: no stored scene {tscene} in {tname}")
    else:
        proto = tclf.current()
    if proto is None:
        stored = tclf.stored_scenes()
        if not stored:
            sys.exit(f"{tname} has no current state and no stored scenes to copy new scenes from")
        proto = tclf.scene(stored[0])
        tscene = str(stored[0])
    print(f"new scenes are copied from {tname}, " + ("current board state" if not tscene.isdigit() else f"scene {tscene}") +
          f" '{get_str(proto, o['scene_title'], o['scene_title_len'])}'")
    if len(proto.raw) != len((clf.current() or clf.scene(clf.stored_scenes()[0])).raw):
        sys.exit("template scene has a different size than the scenes in the output file (different console/version?)")
    if not a.base:   # the blank file's own scene is only a starting point, not part of the output
        for n in clf.stored_scenes():
            clf.put_scene(n, Chunk(b"\x03" + b"\0" * 7))
    focus = make_focus(o, focus_setting, focus_params, mode, channels, sheet, clf, a.focus_file)
    if focus is None and only_built:
        print("WARNING: no Focus - recalling these scenes resets everything else on the board to the blank file's values")
    conflicts, summary = [], {"new": 0, "merged": 0, "replaced": 0, "skipped": 0}

    keys = [int(float(s["key"])) if re.fullmatch(r"\d+(\.0)?", s["key"]) else None for s in sheet["scenes"]]
    numbered = all(k is not None for k in keys)       # QL numbers in the scene column: keep their gaps
    numbers = [first + ((keys[k] - keys[0]) if numbered else k) * step for k in range(len(keys))]
    for k, s in enumerate(sheet["scenes"]):
        n = numbers[k]
        if n > clf.max_scene():
            sys.exit(f"scene {n} is past the last slot ({clf.max_scene()})")
        old = clf.scene(n)
        is_new = old is None
        fresh = is_new or existing == "replace"     # the scene is built from scratch in this run
        wrote = [False]
        if old and existing == "skip":
            summary["skipped"] += 1
            target = None
        elif old and existing == "merge":
            target = Chunk(old.raw); summary["merged"] += 1
        else:
            target = Chunk(proto.raw)
            summary["new" if is_new else "replaced"] += 1
            set_str(target, o["scene_title"], o["scene_title_len"], "")
            set_str(target, o["scene_comment"], o["scene_comment_len"], "")

        def want(p):
            m = mode[p]
            f = s["flags"].get(p, "")
            if f == "N":
                return False, m == "check"
            if f == "Y":
                return target is not None, False
            if m == "set":
                return target is not None, False
            if m == "fill":   # existing scene: don't overwrite, but report
                return target is not None and fresh, not fresh
            return False, m == "check"

        def apply(param, ch, have, should, write):
            w, chk = want(param)
            if (chk or w) and old is not None and have(old) != should:
                conflicts.append(dict(scene=n, title=s["title"], channel=ch or "", param=param,
                                      in_base=have(old), in_sheet=should,
                                      action="overwritten" if w else "kept base"))
            if w:
                write(target)
                wrote[0] = True

        for p, off, ln, val in (("titles", o["scene_title"], o["scene_title_len"], s["title"]),
                                ("comments", o["scene_comment"], o["scene_comment_len"], s["comment"])):
            apply(p, None, lambda c, off=off, ln=ln: get_str(c, off, ln), val[:ln].rstrip(),
                  lambda c, off=off, ln=ln, val=val: set_str(c, off, ln, val))

        for ch, (state, name) in s["cells"].items():
            if not channels.get(ch, {"managed": True})["managed"]:
                continue
            r = resolve(sheet, s, ch, state, name)
            if r["mic"] is not None:
                apply("mutes", ch, lambda c: "ON" if get_on(c, o, ch) else "OFF", "ON" if r["mic"] else "OFF",
                      lambda c: set_on(c, o, ch, r["mic"]))
            if r["label"] is not None:
                apply("names", ch, lambda c: get_name(c, o, ch), r["label"].rstrip(),
                      lambda c: set_name(c, o, ch, r["label"]))
            if r["color"] is not None:
                v = color_value(o, r["color"])
                apply("colors", ch, lambda c: get_color(c, o, ch), r["color"],
                      lambda c: c.raw.__setitem__(o["color"] + ch - 1, v))
            if r["icon"] is not None and mode["icons"] != "keep":
                v = icon_value(o, r["icon"])
                apply("icons", ch, lambda c: get_icon(c, o, ch), r["icon"],
                      lambda c: c.raw.__setitem__(o["icon"] + ch - 1, v))
        # Focus goes on scenes built here, and on existing scenes this run changed something in
        if target is not None and focus is not None:
            differs = old is not None and any(old.raw[x:y] != focus.raw[x:y] for x, y in o["focus_ranges"])
            if fresh or wrote[0]:
                for start, end in o["focus_ranges"]:
                    target.raw[start:end] = focus.raw[start:end]
            if differs:
                conflicts.append(dict(scene=n, title=s["title"], channel="", param="focus",
                                      in_base="different focus", in_sheet=f"focus: {focus_setting}",
                                      action="overwritten" if (fresh or wrote[0]) else "kept base"))
        if target is not None and not fresh and not wrote[0]:
            target = None      # nothing changed: leave the base file's scene byte-for-byte as it was
        if target is not None:
            target.fix_checksum()
            clf.put_scene(n, target)

    if only_built:   # leave only the scenes written by this run
        written = set(numbers)
        for n in clf.stored_scenes():
            if n not in written:
                clf.put_scene(n, Chunk(b"\x03" + b"\0" * 7))
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    clf.save(a.out)
    report = a.report or os.path.splitext(a.out)[0] + " - conflicts.csv"
    if conflicts:
        with open(report, "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(conflicts[0]))
            w.writeheader(); w.writerows(conflicts)
    gaps = sorted(set(range(numbers[0], numbers[-1] + 1)) - set(numbers)) if numbers else []
    print(f"wrote {a.out}: scenes {numbers[0]}..{numbers[-1]}" if numbers else f"wrote {a.out}: no scenes")
    if gaps:
        print(f"  left empty (cut scenes): {', '.join(map(str, gaps))}")
    print("  " + ", ".join(f"{k}={v}" for k, v in summary.items()))
    print("  modes: " + ", ".join(f"{p}={m}" for p, m in mode.items()) + f", existing={existing}")
    print(f"  differences vs base file: {len(conflicts)}" + (f" -> {report}" if conflicts else ""))


# ---------------------------------------------------------------- inspect / diff
def parse_range(r):
    out = []
    for part in r.split(","):
        x, _, y = part.partition("-")
        out += list(range(int(x), int(y or x) + 1))
    return out


def inspect(a):
    o = load_offsets()
    clf = CLF(a.file)
    chs = parse_range(a.channels)
    print(f"file version {clf.model.hex()}, {clf.max_scene()} scene slots, stored: {len(clf.stored_scenes())}")
    targets = [a.scene] if a.scene else clf.stored_scenes()
    targets = ([("current", clf.current())] if clf.current() else []) + \
              [(n, clf.scene(n)) for n in targets if clf.scene(n)]
    for n, c in targets:
        print(f"\n[{n}] '{get_str(c, o['scene_title'], o['scene_title_len'])}'  "
              f"comment='{get_str(c, o['scene_comment'], o['scene_comment_len'])}'  checksum_ok={c.checksum_ok()}")
        fb = c.raw[141:153]
        if c.raw[128]:
            print("   focus on, input channels: " + (",".join(str(i + 1) for i in range(64) if fb[i // 8] & (1 << (i % 8))) or "none"))
        print("   " + "  ".join(f"{ch}:{'ON ' if get_on(c, o, ch) else 'off'} {get_name(c, o, ch)}"
                                + f"/{get_color(c, o, ch)}/{get_icon(c, o, ch)}" for ch in chs))


def diff_chunks(a_path, b_path):
    A, B = CLF(a_path), CLF(b_path)
    out = []
    for i, (x, y) in enumerate(zip(A.chunks, B.chunks)):
        if x.raw != y.raw and len(x.raw) == len(y.raw):
            d = [k for k in range(len(x.raw)) if x.raw[k] != y.raw[k]]
            out.append((i, x, y, d))
        elif len(x.raw) != len(y.raw):
            out.append((i, x, y, None))
    return A, out


def diff(a):
    A, out = diff_chunks(a.a, a.b)
    names = {} if A.scene_file else {A.scene_first + A.scene_count - 1: "current scene"}
    names.update({A.scene_first + n - 1: f"scene {n}" for n in range(1, A.max_scene() + 1)})
    for i, x, y, d in out:
        label = names.get(i, f"chunk {i}")
        if d is None:
            print(f"{label}: size {len(x.raw)} -> {len(y.raw)}")
            continue
        d = [k for k in d if k < len(x.raw) - 0]  # all differing offsets
        print(f"{label}: {len(d)} bytes differ")
        for k in d[:60]:
            print(f"   offset {k}: {x.raw[k]:3d} -> {y.raw[k]:3d}")


# ---------------------------------------------------------------- QL Editor channel-name CSV
def write_csv(a):
    """Fill QL Editor's InName.csv (File > Import CSV) with labels/colors/icons from one scene of the sheet.
    The CSV only sets the board's current names/colors/icons (not per scene), so pick the scene to snapshot."""
    sheet = read_sheet(a.sheet)
    rows = sheet["scenes"]
    pick = next((s for s in rows if s["key"] == str(a.scene)), None) if a.scene else rows[0]
    if pick is None:
        sys.exit(f"scene {a.scene} not in sheet")
    out, changed = [], 0
    for line in open(a.template, newline="").read().splitlines():
        f = line.split(",")
        if len(f) >= 4 and f[0].startswith("_") and f[0][1:].isdigit():
            ch = int(f[0][1:])
            if ch in pick["cells"] and sheet["channels"].get(ch, {"managed": True})["managed"]:
                r = resolve(sheet, pick, ch, *pick["cells"][ch])
                if r["label"] and not a.no_names:
                    f[1] = to_ascii(r["label"])[:8].decode()
                if r["color"] and not a.no_colors:
                    f[2] = r["color"]
                if r["icon"] and not r["icon"].startswith("#") and not a.no_icons:
                    f[3] = r["icon"]
                changed += 1
            line = ",".join(f)
        out.append(line)
    with open(a.out, "w", newline="") as fh:
        fh.write("\r\n".join(out) + "\r\n")
    print(f"wrote {a.out}: {changed} channels from scene {pick['key']} '{pick['title']}'")


def learn_icons(a):
    """Pair each channel's icon byte in a full show file with the icon name QL Editor wrote to
    InName.csv for the same file, and remember the names."""
    clf, o = CLF(a.clf), load_offsets()
    cur = clf.current()
    if cur is None:
        sys.exit("needs a full show file (File > Save As), not a scene-only file")
    learned = dict(o.get("icon_values", {}))
    for line in open(a.csv, newline="").read().splitlines():
        f = line.split(",")
        if len(f) >= 4 and f[0].startswith("_") and f[0][1:].isdigit() and f[3]:
            learned[f[3]] = cur.raw[o["icon"] + int(f[0][1:]) - 1]
    saved = {}
    if os.path.exists(OFFSETS_FILE):
        saved = json.load(open(OFFSETS_FILE))
    saved["icon_values"] = learned
    with open(OFFSETS_FILE, "w") as fh:
        json.dump(saved, fh, indent=2)
    print(f"{len(learned)} icon names known -> {OFFSETS_FILE}")
    for k, v in sorted(learned.items(), key=lambda x: x[1]):
        print(f"   #{v:<3} {k}")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("sheet"); b.add_argument("--base"); b.add_argument("--out", required=True)
    b.add_argument("--only-built", action="store_true", help="drop every scene this run didn't write")
    b.add_argument("--focus", help="auto | none | a scene number to copy Focus from")
    b.add_argument("--focus-params", help="auto | e.g. ON,Name")
    b.add_argument("--focus-file", help="file holding the --focus scene (default: the base file)")
    b.add_argument("--existing", choices=("merge", "replace", "skip"))
    for prm in PARAMS:
        b.add_argument(f"--{prm}", choices=MODES)
    b.add_argument("--template-file", help="file to copy new scenes from (default: base file or blank file)")
    b.add_argument("--template-scene", help="current | a stored scene number (in the template file)")
    b.add_argument("--first-scene", type=int); b.add_argument("--step", type=int); b.add_argument("--report")
    i = sub.add_parser("inspect"); i.add_argument("file"); i.add_argument("--scene", type=int)
    i.add_argument("--channels", default="1-18")
    d = sub.add_parser("diff"); d.add_argument("a"); d.add_argument("b")
    v = sub.add_parser("csv"); v.add_argument("sheet"); v.add_argument("--template", required=True)
    v.add_argument("--out", required=True); v.add_argument("--scene")
    v.add_argument("--no-names", action="store_true"); v.add_argument("--no-colors", action="store_true")
    v.add_argument("--no-icons", action="store_true")
    li = sub.add_parser("learn-icons"); li.add_argument("clf"); li.add_argument("csv")
    a = p.parse_args()
    {"csv": write_csv, "learn-icons": learn_icons, "build": build, "inspect": inspect, "diff": diff}[a.cmd](a)


if __name__ == "__main__":
    main()
