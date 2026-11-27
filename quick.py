#!/usr/bin/env python3
"""
quick.py - small changes before a show, and what to do on the board by hand to match.

The idea: the board already has the show's scenes. When something small changes (a sound cue, a mic in one
scene, a cut scene...), you change the PLOT INPUT, remake the files, and this compares the new scene file with
a snapshot of what's on the board. It lists only what differs, as steps to do on the console by hand, so
you don't have to load a new file.

    python3 quick.py "shows/My Show"                      what differs from the board snapshot, as board steps
    python3 quick.py "shows/My Show" --snapshot           the board now matches the scene file: take a new snapshot
    python3 quick.py "shows/My Show" --against FILE.CLF   compare with another file (e.g. a show file saved from the board)

The snapshot is output/board snapshot/on the board.CLF. The app (gui.py, Quick changes tab) does all of this
for you, and also makes the PLOT INPUT edits. Cutting a scene keeps every other scene's number (the ql
column), so only that scene is affected on the board.
"""
import argparse, glob, json, os, re, shutil, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mic_plot_to_clf as C
import plot_io, settings_io

SNAP_DIR = os.path.join("output", "board snapshot")
SNAP = os.path.join(SNAP_DIR, "on the board.CLF")
LOG = os.path.join(SNAP_DIR, "changes since.json")
MANY = 6          # more scenes than this to re-store by hand: loading them may be quicker


# ------------------------------------------------------------------ files
def scene_file(folder):
    """the show's current output scene file (the one the app's builds write)"""
    clfs = [p for p in glob.glob(os.path.join(folder, "output", "*.[cC][lL][fF]"))]
    return max(clfs, key=os.path.getmtime) if clfs else None


def snapshot_path(folder):
    return os.path.join(folder, SNAP)


META = os.path.join(SNAP_DIR, "about.json")


def take_snapshot(folder, src=None, loaded=None, name=None, version=None):
    """record what's on the board: the show's current scene file, or a file you loaded earlier.
    If that file's scenes have other numbers than the show's (e.g. a file's 1-60 loaded into the board's 101-160),
    they're moved to the show's numbers. loaded = when it went on the board (text, e.g. 2026-11-02)."""
    current = scene_file(folder)
    from_output = src is None
    src = src or current
    if not src:
        raise ValueError("there's no scene file yet: make the board scenes first")
    os.makedirs(os.path.join(folder, SNAP_DIR), exist_ok=True)
    clf = C.CLF(src)
    have = clf.stored_scenes()
    if not have:
        raise ValueError("that file has no scenes in it")
    shift = 0
    if current and not from_output:
        show = C.CLF(current).stored_scenes()
        if show and not set(have) & set(range(min(show), max(show) + 1)):
            shift = min(show) - min(have)      # loaded into the board at the show's numbers
    tmp = snapshot_path(folder) + ".new"
    if shift:
        chunks = {n: clf.scene(n) for n in have}
        for n in have:
            clf.put_scene(n, C.Chunk(b"\x03" + b"\0" * 7))
        for n, c in chunks.items():
            if not 1 <= n + shift <= clf.max_scene():
                raise ValueError(f"scene {n} moved by {shift} doesn't fit on the board")
            clf.put_scene(n + shift, c)
        clf.save(tmp)
    else:
        shutil.copy2(src, tmp)
    os.replace(tmp, snapshot_path(folder))
    meta = dict(source=name or os.path.basename(src), from_output=from_output,
                source_date=time.strftime("%Y-%m-%d %H:%M", time.localtime(os.path.getmtime(src))),
                loaded=loaded or (time.strftime("%Y-%m-%d %H:%M") if from_output else
                                  time.strftime("%Y-%m-%d %H:%M", time.localtime(os.path.getmtime(src)))),
                taken=time.strftime("%Y-%m-%d %H:%M"), shift=shift, version=version, by_hand={},
                scenes=f"{min(have)}–{max(have)}" + (f" → {min(have) + shift}–{max(have) + shift}" if shift else ""))
    write_meta(folder, meta)
    write_log(folder, [])
    if version is None:                     # keep a copy of what went on the board in the history too
        e = archive(folder, snapshot_path(folder), how="loaded" if not from_output else "build",
                    label=meta["source"], when=meta["loaded"] if not from_output else None, pin=True)
        meta["version"] = e["id"] if e else latest_id(folder)
        write_meta(folder, meta)
    else:
        pin(folder, version, True)
    return meta


def write_meta(folder, meta):
    with open(os.path.join(folder, META), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=1)


def snapshot_meta(folder):
    try:
        with open(os.path.join(folder, META), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def read_log(folder):
    try:
        with open(os.path.join(folder, LOG), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return []


def write_log(folder, items):
    os.makedirs(os.path.join(folder, SNAP_DIR), exist_ok=True)
    with open(os.path.join(folder, LOG), "w", encoding="utf-8") as f:
        json.dump(items, f, indent=1)


def log(folder, text, backup=None):
    items = read_log(folder)
    items.append(dict(time=time.strftime("%Y-%m-%d %H:%M"), text=text, backup=backup and os.path.relpath(backup, folder)))
    write_log(folder, items)


def undo(folder):
    """put back the PLOT INPUT from before the last change in the log"""
    items = read_log(folder)
    if not items or not items[-1].get("backup"):
        raise ValueError("nothing to undo")
    last = items.pop()
    plot = plot_io.find_plot(folder)
    if plot_io.excel_has(plot):
        raise ValueError("Excel has the PLOT INPUT open. Close it first.")
    plot_io.backup(plot)
    shutil.copy2(os.path.join(folder, last["backup"]), plot)
    os.utime(plot)
    write_log(folder, items)
    return last["text"]


# ------------------------------------------------------------------ scene file history
# Every scene file the app makes (and every file you say you loaded) is kept, gzipped (~0.4 MB instead of 3 MB),
# in output/scene history/, with when it was made and what changed. The last KEEP are kept, plus every one that
# was on the board or that you pinned; older ones are deleted. You can say any of them is what's on the board,
# preview what differs, or save a copy back out as a .CLF.
HIST_DIR = os.path.join("output", "scene history")
HIST = os.path.join(HIST_DIR, "history.json")
KEEP = 25


def read_history(folder):
    try:
        with open(os.path.join(folder, HIST), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return []


def write_history(folder, items):
    os.makedirs(os.path.join(folder, HIST_DIR), exist_ok=True)
    tmp = os.path.join(folder, HIST) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(items, f, indent=1)
    os.replace(tmp, os.path.join(folder, HIST))


def latest_id(folder):
    h = read_history(folder)
    return h[-1]["id"] if h else None


def _sha(path):
    import hashlib
    with open(path, "rb") as f:
        return hashlib.sha1(f.read()).hexdigest()


def version_file(folder, vid):
    """a kept version as a .CLF (unpacked into a temporary file next to the history)"""
    import gzip
    e = next((e for e in read_history(folder) if e["id"] == vid), None)
    if not e:
        raise ValueError("that version isn't kept any more")
    out = os.path.join(folder, HIST_DIR, ".open", vid + ".CLF")
    if not os.path.exists(out):
        os.makedirs(os.path.dirname(out), exist_ok=True)
        for old in glob.glob(os.path.join(folder, HIST_DIR, ".open", "*.CLF")):      # only a few unpacked at a time
            if time.time() - os.path.getmtime(old) > 600:
                os.remove(old)
        with gzip.open(os.path.join(folder, HIST_DIR, e["file"]), "rb") as f, open(out + ".tmp", "wb") as g:
            shutil.copyfileobj(f, g)
        os.replace(out + ".tmp", out)
    return out


def summarize(old_path, new_path, chans):
    """what changed between two scene files, in a line"""
    ch = compare(old_path, new_path, chans)
    mics = [c["n"] for c in ch if c["kind"] == "changed" and c["ch"]]
    text = [c["n"] for c in ch if c["kind"] == "changed" and not c["ch"]]
    cut = [c["n"] for c in ch if c["kind"] == "cut"]
    add = [c["n"] for c in ch if c["kind"] == "added"]
    short = lambda xs: ", ".join(map(str, xs[:10])) + (f" … (+{len(xs) - 10})" if len(xs) > 10 else "")
    parts = ([f"mics in {len(mics)} scene{'s' * (len(mics) > 1)}: {short(mics)}"] if mics else []) + \
            ([f"titles / comments only: {short(text)}"] if text else []) + \
            ([f"cut: {short(cut)}"] if cut else []) + ([f"added: {short(add)}"] if add else [])
    return "; ".join(parts) or "no board differences (cues / notes / sheets only)", dict(mics=mics, text=text, cut=cut, added=add)


def archive(folder, path, how="build", label="", when=None, pin=False):
    """keep a copy of this scene file (if it isn't the same as the last kept one). Returns the new entry or None."""
    import gzip
    if not path or not os.path.exists(path):
        return None
    h = read_history(folder)
    sha = _sha(path)
    same = next((e for e in h if e["sha"] == sha), None)
    if same:
        if pin and not same.get("pin"):
            same["pin"] = True
            write_history(folder, h)
        return None
    vid = time.strftime("%Y%m%d-%H%M%S") + "-" + sha[:6]
    os.makedirs(os.path.join(folder, HIST_DIR), exist_ok=True)
    with open(path, "rb") as f, gzip.open(os.path.join(folder, HIST_DIR, vid + ".CLF.gz"), "wb", compresslevel=6) as g:
        shutil.copyfileobj(f, g)
    entry = dict(id=vid, file=vid + ".CLF.gz", sha=sha, how=how, label=label or os.path.basename(path),
                 made=when or time.strftime("%Y-%m-%d %H:%M", time.localtime(os.path.getmtime(path))),
                 kept=time.strftime("%Y-%m-%d %H:%M"), pin=pin, size=os.path.getsize(os.path.join(folder, HIST_DIR, vid + ".CLF.gz")))
    # what changed since the one before, and the plot changes in between (from the change log)
    prev = h[-1] if h else None
    try:
        a = plot_io.analyze(folder)
        if prev and a.get("ok"):
            entry["summary"], entry["detail"] = summarize(version_file(folder, prev["id"]), path, a["board"])
    except Exception as e:
        entry["summary"] = f"(couldn't compare: {e})"
    if prev:
        entry["notes"] = [l["text"] for l in read_log(folder) if l["time"] >= prev["kept"][:16]][-12:]
    h.append(entry)
    write_history(folder, prune(folder, h))
    return entry


def prune(folder, h):
    """keep the last KEEP, plus pinned ones / ones that were on the board, plus the newest"""
    on_board = snapshot_meta(folder).get("version")
    loose = [e for e in h if not e.get("pin") and e["id"] != on_board]
    drop = {e["id"] for e in loose[:-KEEP]} if len(loose) > KEEP else set()
    drop.discard(h[-1]["id"])
    for e in h:
        if e["id"] in drop:
            try:
                os.remove(os.path.join(folder, HIST_DIR, e["file"]))
            except OSError:
                pass
    return [e for e in h if e["id"] not in drop]


def pin(folder, vid, on=True):
    h = read_history(folder)
    for e in h:
        if e["id"] == vid:
            e["pin"] = bool(on)
    write_history(folder, h)


def note_version(folder, vid, text):
    h = read_history(folder)
    for e in h:
        if e["id"] == vid:
            e["note"] = text
    write_history(folder, h)


def snapshot_from_version(folder, vid, loaded):
    e = next((e for e in read_history(folder) if e["id"] == vid), None)
    if not e:
        raise ValueError("that version isn't kept any more")
    return take_snapshot(folder, version_file(folder, vid), loaded, name=e["label"] + f" (made {e['made']})", version=vid)


def catch_up(folder):
    """keep the current scene file, and (once) the file that's on the board, if they aren't in the history yet"""
    meta = snapshot_meta(folder)
    if meta and not meta.get("version") and os.path.exists(snapshot_path(folder)):
        e = archive(folder, snapshot_path(folder), how="loaded", label=meta.get("source", "on the board"),
                    when=meta.get("loaded"), pin=True)
        meta["version"] = e["id"] if e else next((x["id"] for x in read_history(folder) if x["sha"] == _sha(snapshot_path(folder))), None)
        meta.setdefault("by_hand", {})
        write_meta(folder, meta)
    cur = scene_file(folder)
    if cur:
        archive(folder, cur, how="build", label=os.path.basename(cur))


# ------------------------------------------------------------------ changes done on the board by hand
def mark_by_hand(folder, scenes, done=True):
    """you did these scenes' steps on the console by hand: the snapshot of the board takes those scenes from the
    current scene file (and keeps what it had, so it can be undone)"""
    import base64, gzip
    meta = snapshot_meta(folder)
    if not meta or not os.path.exists(snapshot_path(folder)):
        raise ValueError("tell the app what's on the board first")
    bh = meta.setdefault("by_hand", {})
    snap = C.CLF(snapshot_path(folder))
    if done:
        cur = C.CLF(scene_file(folder))
        for n in scenes:
            old = snap.scene(n)
            if str(n) not in bh:                # remember what the board had before the first change by hand
                bh[str(n)] = dict(was=base64.b64encode(gzip.compress(bytes(old.raw))).decode() if old else "")
            bh[str(n)]["time"] = time.strftime("%Y-%m-%d %H:%M")
            new = cur.scene(n)
            snap.put_scene(n, C.Chunk(bytes(new.raw)) if new else C.Chunk(b"\x03" + b"\0" * 7))
    else:
        for n in scenes:
            e = bh.pop(str(n), None)
            if e is None:
                continue
            snap.put_scene(n, C.Chunk(gzip.decompress(base64.b64decode(e["was"]))) if e["was"] else C.Chunk(b"\x03" + b"\0" * 7))
    tmp = snapshot_path(folder) + ".new"
    snap.save(tmp)
    os.replace(tmp, snapshot_path(folder))
    write_meta(folder, meta)
    return sorted(int(k) for k in bh)


# ------------------------------------------------------------------ comparing two scene files
def scene_state(c, o, chans):
    return dict(title=C.get_str(c, o["scene_title"], o["scene_title_len"]),
                comment=C.get_str(c, o["scene_comment"], o["scene_comment_len"]),
                ch={ch: dict(on=C.get_on(c, o, ch), name=C.get_name(c, o, ch), color=C.get_color(c, o, ch)) for ch in chans})


def compare(old_path, new_path, chans):
    """scene-by-scene differences, only for the scene range of the new file"""
    o = C.load_offsets()
    A, B = C.CLF(old_path), C.CLF(new_path)
    new_n = B.stored_scenes()
    if not new_n:
        return []
    lo, hi = min(new_n), max(new_n)
    nums = sorted(set(new_n) | {n for n in A.stored_scenes() if lo <= n <= hi})
    out = []
    for n in nums:
        a, b = A.scene(n), B.scene(n)
        if a and not b:
            out.append(dict(n=n, kind="cut", old=scene_state(a, o, chans)))
        elif b and not a:
            prev = max((m for m in new_n if m < n), default=None)
            out.append(dict(n=n, kind="added", new=scene_state(b, o, chans), prev=prev,
                            prev_state=scene_state(B.scene(prev), o, chans) if prev else None))
        else:
            x, y = scene_state(a, o, chans), scene_state(b, o, chans)
            chg = {}
            for ch in chans:
                d = {k: (x["ch"][ch][k], y["ch"][ch][k]) for k in ("on", "name", "color") if x["ch"][ch][k] != y["ch"][ch][k]}
                if d:
                    chg[ch] = d
            if chg or x["title"] != y["title"] or x["comment"] != y["comment"]:
                out.append(dict(n=n, kind="changed", title=(x["title"], y["title"]), comment=(x["comment"], y["comment"]),
                                ch=chg, new_title=y["title"]))
    return out


# ------------------------------------------------------------------ board steps
HOW_TO = [
    "Recall a scene: pick its number with the SCENE MEMORY ▲ / ▼ keys, then press RECALL.",
    "Mic on / off: press the channel's ON key.",
    "Name / color: press the channel's SEL key, then touch the channel name on the screen to open its name "
    "window; type the name (8 characters) and pick the color.",
    "Store: press STORE (SCENE MEMORY), check the scene number, keep the title (or type the new one), and "
    "confirm to overwrite. Everything on the board is stored, but each scene's Focus means only the mic "
    "channels' on/off and names are recalled.",
    "After storing, check in the scene list that the scene still has Focus on, like the others.",
]


def ch_steps(d, ch, mic_no=None):
    label = f"ch{ch}" + (f" (mic {mic_no})" if mic_no else "")
    bits = []
    if "on" in d:
        bits.append(f"turn it {'ON' if d['on'][1] else 'OFF'}")
    if "name" in d:
        bits.append(f"name “{d['name'][1]}” (was “{d['name'][0]}”)")
    if "color" in d:
        bits.append(f"color {d['color'][1]} (was {d['color'][0]})")
    return [f"{label}: " + ", ".join(bits)] if bits else []


def board_steps(changes, mic_numbers=None):
    """what to do on the console, scene by scene"""
    mic_numbers = mic_numbers or {}
    out = []
    for c in changes:
        n = c["n"]
        if c["kind"] == "cut":
            out.append(dict(n=n, kind="cut", head=f"QL {n} is cut: “{c['old']['title']}”", steps=[
                f"Easiest: leave it on the board and skip it: go from the scene before it straight to the one after.",
                f"Or clear scene {n} in the board's scene list, so it can't be recalled by accident.",
                "Every other scene keeps its number."]))
        elif c["kind"] == "added":
            st = [f"Recall the scene before it (QL {c['prev']})." if c["prev"] else "Recall the first scene."]
            ref = c["prev_state"]
            for ch, s in c["new"]["ch"].items():
                d = {k: (ref["ch"][ch][k], s[k]) for k in ("on", "name", "color") if ref and ref["ch"][ch][k] != s[k]} if ref else \
                    {k: ("?", s[k]) for k in ("on", "name", "color")}
                st += ch_steps(d, ch, mic_numbers.get(ch))
            st += [f"Store it as a NEW scene, number {n}, title “{c['new']['title']}”.",
                   "Set its Focus like the other show scenes (input channels: the mic channels; ON and Name), "
                   "or it will recall everything, faders included.",
                   "Or load just this scene from the new scene file in QL Editor."]
            out.append(dict(n=n, kind="added", head=f"QL {n} is new: “{c['new']['title']}”", steps=st))
        else:
            st, chs = [], c["ch"]
            for ch in sorted(chs):
                st += ch_steps(chs[ch], ch, mic_numbers.get(ch))
            only_text = not chs
            if c["title"][0] != c["title"][1]:
                st.append(f"title: “{c['title'][1]}” (was “{c['title'][0]}”)")
            if c["comment"][0] != c["comment"][1]:
                st.append(f"comment: “{c['comment'][1]}” (was “{c['comment'][0]}”)")
            if only_text:
                st = ["In the scene list (no need to recall or store):"] + st
            else:
                st = [f"Recall {n}."] + st + [f"Store back to {n} (overwrite)."]
            out.append(dict(n=n, kind="changed", head=f"QL {n}: “{c['new_title']}”", steps=st, text_only=only_text,
                            minor=only_text))
    stores = [s["n"] for s in out if s["kind"] == "added" or (s["kind"] == "changed" and not s.get("text_only"))]
    tip = ""
    if len(stores) > MANY:
        tip = (f"{len(stores)} scenes need re-storing. It may be quicker to load just those scenes "
               f"({', '.join(map(str, stores))}) from the new scene file through QL Editor.")
    return out, tip


def status(folder, against=None):
    """everything the Quick changes tab shows"""
    new = scene_file(folder)
    base = against or snapshot_path(folder)
    a = plot_io.analyze(folder)
    if not against:
        try:
            catch_up(folder)
        except Exception:
            pass
    res = dict(scene_file=os.path.relpath(new, folder) if new else None, snapshot=None, log=read_log(folder),
               ok=a.get("ok", False), error=a.get("error", ""), changes=[], steps=[], tip="", how_to=HOW_TO,
               history=[{k: v for k, v in e.items() if k != "sha"} for e in read_history(folder)])
    if not os.path.exists(base):
        return res
    res["snapshot"] = dict(path=os.path.relpath(base, folder), mtime=os.path.getmtime(base),
                           **({} if against else snapshot_meta(folder)))
    bh = res["snapshot"].pop("by_hand", None) or {}
    res["snapshot"]["by_hand"] = {k: v.get("time", "") for k, v in bh.items()}
    sha = _sha(new) if new else None
    res["current_version"] = next((e["id"] for e in read_history(folder) if e["sha"] == sha), None)
    if not new or not a.get("ok"):
        return res
    chans = a["board"]
    mic_numbers = {int(k): v for k, v in a["mic_numbers"].items()}
    changes = compare(base, new, chans)
    res["steps"], res["tip"] = board_steps(changes, mic_numbers)
    res["changes"] = len(changes)
    res["major"] = sum(1 for s in res["steps"] if not s.get("minor"))
    res["minor"] = sum(1 for s in res["steps"] if s.get("minor"))
    return res


# ------------------------------------------------------------------ editing the plot (used by the app)
def numbers(d, first):
    """QL number of each grid row (None for rows with no scene name): same rule as make_sheets.py"""
    cols = d["columns"]
    sc = next(i for i, c in enumerate(cols) if c["kind"] == "scene")
    qi = next((i for i, c in enumerate(cols) if c["kind"] == "ql"), None)
    out, prev = [], None
    for r in d["rows"]:
        if not str(r[sc]).strip():
            out.append(None)
            continue
        q = str(r[qi]).strip() if qi is not None else ""
        num = int(float(q)) if re.fullmatch(r"\d+(\.0)?", q) else (first if prev is None else prev + 1)
        out.append(num)
        prev = num
    return out


def ensure_ql(d):
    if not any(c["kind"] == "ql" for c in d["columns"]):
        d["columns"].insert(0, dict(head="ql", kind="ql"))
        d["rows"] = [[""] + list(r) for r in d["rows"]]
    return next(i for i, c in enumerate(d["columns"]) if c["kind"] == "ql")


def col_of(d, kind, ch=None, add=True):
    for i, c in enumerate(d["columns"]):
        if c["kind"] == kind and (ch is None or c.get("ch") == ch):
            return i
    if not add:
        raise ValueError(f"the plot has no {kind} column")
    sc = next(i for i, c in enumerate(d["columns"]) if c["kind"] == "scene")     # e.g. a new sq column
    at = next((i for i, c in enumerate(d["columns"]) if c["kind"] == "ch"), len(d["columns"]))
    at = max(at, sc + 1)
    d["columns"].insert(at, dict(head=kind, kind=kind))
    d["rows"] = [list(r[:at]) + [""] + list(r[at:]) for r in d["rows"]]
    return at


def mic_text(old, state, name=None):
    """a mic cell with a new state; keeps its notes and (unless given) its name"""
    main, *notes = [p.strip() for p in (old or "").split("|")]
    word, _, rest = main.partition(" ")
    rest = rest.strip()
    if word.upper() == "SWITCH" and state != "SWITCH":
        rest = ""
    if name is not None:
        rest = name.strip()
    if state == "SWITCH" and word.upper() != "SWITCH" and name is None:
        rest = ""
    if state == "OUT" and not rest and not notes:
        return ""
    return " | ".join([f"{state} {rest}".strip()] + notes)


def edit(folder, op):
    """one small change to the PLOT INPUT. Returns (description for the log, backup path)."""
    plot = plot_io.find_plot(folder)
    d = plot_io.read(plot)
    first = settings_io.run_file(os.path.join(folder, "show_settings.py"))["FIRST_SCENE"]
    nums = numbers(d, first)
    sc = next(i for i, c in enumerate(d["columns"]) if c["kind"] == "scene")
    n = int(op.get("n", 0))
    if n not in nums:
        raise ValueError(f"there's no QL {n}")
    r = nums.index(n)
    title = d["rows"][r][sc] if r is not None else ""
    kind = op["op"]
    if kind == "mic":
        ch = int(op["ch"])
        i = col_of(d, "ch", ch, add=False)
        old = d["rows"][r][i]
        new = mic_text(old, op["state"], op.get("name"))
        if new == old:
            raise ValueError("that's already how it is")
        d["rows"][r][i] = new
        text = f"QL {n} {title}: ch{ch} {old or 'blank'} → {new or 'blank (offstage)'}"
    elif kind == "text":
        k = op["kind"]
        if k not in ("sq", "pq", "cue", "page", "notes", "scene"):
            raise ValueError("can't change that here")
        i = col_of(d, k)
        old = d["rows"][r][i]
        new = str(op.get("value", "")).strip()
        if new == old:
            raise ValueError("nothing changed")
        if k == "scene" and not new:
            raise ValueError("a scene needs a name (to cut it, use Cut)")
        d["rows"][r][i] = new
        what = {"sq": "sound cues", "pq": "projection cues", "cue": "GO cue", "page": "page", "notes": "notes", "scene": "name"}[k]
        text = f"QL {n} {title}: {what} “{old.replace(chr(10), ' / ') or '—'}” → “{new.replace(chr(10), ' / ') or '—'}”"
    elif kind == "cut":
        qi = ensure_ql(d)
        sc = next(i for i, c in enumerate(d["columns"]) if c["kind"] == "scene")
        nxt = next((k for k in range(r + 1, len(d["rows"])) if nums[k] is not None), None)
        if nxt is not None and not str(d["rows"][nxt][qi]).strip():
            d["rows"][nxt][qi] = str(nums[nxt])          # the next scene keeps its number
        del d["rows"][r]
        text = f"QL {n} {title}: cut (the other scenes keep their numbers)"
    elif kind == "add":
        new_title = str(op.get("title", "")).strip()
        if not new_title:
            raise ValueError("give the new scene a name")
        after = r
        qi = ensure_ql(d)
        sc = next(i for i, c in enumerate(d["columns"]) if c["kind"] == "scene")
        row = [""] * len(d["columns"])
        row[sc] = new_title
        act = next((i for i, c in enumerate(d["columns"]) if c["kind"] == "act"), None)
        if act is not None and after is not None:
            row[act] = d["rows"][after][act]
        at = (after + 1) if after is not None else 0
        free = n + 1 if after is not None else None
        nxt = next((nums[k] for k in range(at, len(nums)) if nums[k] is not None), None)
        if free is not None and nxt is not None and nxt > free:
            row[qi] = str(free)                          # a free number (e.g. a cut scene's): nothing else moves
        d["rows"].insert(at, row)
        text = f"new scene “{new_title}” after QL {n}"
    else:
        raise ValueError("unknown change")
    # check the numbering before saving
    after_nums = [x for x in numbers(d, first) if x is not None]
    if any(b <= a for a, b in zip(after_nums, after_nums[1:])):
        raise ValueError("that would give two scenes the same QL number")
    if after_nums and after_nums[-1] > plot_io.QL_SLOTS:
        raise ValueError(f"that would put a scene past QL {plot_io.QL_SLOTS}")
    if kind == "add":
        new_numbers = numbers(d, first)
        rest = new_numbers[:at] + new_numbers[at + 1:]            # the old rows, in the same order
        moved = [o for o, x in zip(nums, rest) if o is not None and o != x]
        text += f" (QL {new_numbers[at]})"
        if moved:
            if not op.get("renumber"):
                raise ValueError(f"RENUMBER:{len(moved)}:{moved[0]}:{moved[-1]}")
            text += f"; QL {moved[0]}–{moved[-1]} move up by one"
    bak = plot_io.write(plot, d, d["mtime"])
    log(folder, text, bak)
    return text, bak


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("show", help="the show folder, e.g. shows/My Show")
    ap.add_argument("--snapshot", action="store_true", help="the board now matches the scene file: take a new snapshot")
    ap.add_argument("--snapshot-file", help="with --snapshot: the .CLF you actually loaded (its scenes are moved to the "
                                            "show's numbers if they were loaded at other numbers)")
    ap.add_argument("--loaded", help="with --snapshot: when it went on the board, e.g. 2026-11-02")
    ap.add_argument("--against", help="compare with this .CLF instead of the snapshot")
    a = ap.parse_args()
    folder = os.path.abspath(a.show)
    if a.snapshot:
        m = take_snapshot(folder, a.snapshot_file, a.loaded)
        print(f"snapshot: {m['source']}, scenes {m['scenes']}, on the board since {m['loaded']}")
        return
    s = status(folder, a.against)
    if not s["snapshot"]:
        sys.exit("no board snapshot yet. Once the board matches the scene file, run with --snapshot.")
    print(f"comparing {s['scene_file']} with {s['snapshot']['path']}")
    if not s["steps"]:
        print("nothing to do on the board")
    major = [x for x in s["steps"] if not x.get("minor")]
    minor = [x for x in s["steps"] if x.get("minor")]
    if s["steps"] and not major:
        print("mics all match; only titles / comments differ (optional):")
    for st in major + ([dict(head=f"--- optional: titles / comments only ({len(minor)} scenes)", steps=[])] if minor and major else []) + minor:
        print(f"\n{st['head']}")
        for t in st["steps"]:
            print(f"  - {t}")
    if s["tip"]:
        print("\n" + s["tip"])


if __name__ == "__main__":
    main()
