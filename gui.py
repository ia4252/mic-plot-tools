#!/usr/bin/env python3
"""
gui.py - the Mic Plot app. Opens in your web browser; everything runs on this computer.

    python3 gui.py            (or double-click "Mic Plot Tools.command")
    python3 gui.py --no-browser
    python3 gui.py --keep-running    (don't stop when the page is closed)

What's in it:
  - a dashboard per show: run everything in one click, what's out of date, the mic grid, problems,
    board titles, switches, cues, cast (pick and arrange the panels yourself);
  - a spreadsheet-style editor for the PLOT INPUT (click a mic cell, press O / L / I / F / S ...);
  - every setting as a form (no file editing), with a preview where it helps;
  - a new-show wizard (channels, cast, scene list, or start from a colored plot);
  - board files, outputs, backups and the docs;
  - show mode: a full-screen, one-scene-at-a-time reference for running the show;
  - a print view: cast list, characters, mics, run sheet, switches, cues... as paper or PDF.

Nothing here is needed: every button runs the same scripts and file formats you can use by hand.
The page files are in app/. Close the Terminal window (or press Ctrl-C) to stop it.
"""
import base64, glob, json, os, re, secrets, shutil, socket, subprocess, sys, threading, time, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cues_import, live, plot_io, quick, settings_io

APP = os.path.join(HERE, "app")
PREFS = os.path.join(HERE, "app_prefs.json")
TOKEN = secrets.token_urlsafe(16)          # only the page this script opens can use the API
PY = sys.executable
UPLOAD_TYPES = {"board": (".clf",), "plot": (".xlsx",), "cues": (".xlsx", ".csv")}
CUE_DIR = "cue sheets"
MAX_UPLOAD = 60 * 1024 * 1024
INCOMING = os.path.join(HERE, "shows", ".incoming")     # wizard uploads wait here until the show exists


def rel(p):
    return os.path.relpath(p, HERE)


def inside(p):
    p = os.path.abspath(os.path.join(HERE, p))
    if os.path.commonpath([p, HERE]) != HERE:
        raise ValueError("that file isn't in the tools folder")
    return p


def show_dir(a):
    d = inside(a["show"])
    if not os.path.isdir(d):
        raise ValueError("no such show")
    return d


def run(args, timeout=600):
    """run a script from the tools folder; return (ok, what it printed)"""
    try:
        r = subprocess.run([PY, *args], cwd=HERE, capture_output=True, text=True, timeout=timeout,
                           env={**os.environ, "PYTHONWARNINGS": "ignore"})
    except subprocess.TimeoutExpired:
        return False, "took too long and was stopped"
    out = (r.stdout + r.stderr).strip()
    return r.returncode == 0, out or ("done" if r.returncode == 0 else f"failed (exit {r.returncode})")


def show_folders():
    out = []
    for d in sorted(glob.glob(os.path.join(HERE, "shows", "*"))):
        if os.path.isdir(d):
            out.append(dict(name=os.path.basename(d), path=rel(d), example=False))
    ex = os.path.join(HERE, "examples", "Example Show")
    if os.path.isdir(ex):
        out.append(dict(name="Example Show", path=rel(ex), example=True))
    return out


def finfo(p):
    return dict(path=rel(p), name=os.path.basename(p), mtime=os.path.getmtime(p), size=os.path.getsize(p))


def output_name(folder):
    try:
        return settings_io.run_file(os.path.join(folder, "show_settings.py"))["OUTPUT_NAME"]
    except ValueError:
        return "Mic Plot"


def files(folder):
    """the files of a show the app lists: outputs, board files, colored plots, backups"""
    st = plot_io.file_status(folder)
    plot = plot_io.find_plot(folder)
    named = lambda n: os.path.join(folder, n)
    clfs, colored = [], []
    for root, dirs, fs in os.walk(folder):
        dirs[:] = [d for d in dirs if d not in ("reference files", "backups")]
        for n in fs:
            p = os.path.join(root, n)
            if n.startswith("~$") or n.startswith("."):
                continue
            if n.lower().endswith(".clf"):
                clfs.append(finfo(p))
            elif n.lower().endswith(".xlsx") and root == folder and not re.search(r" - (PLOT INPUT|SHOW|SCRIPT INPUT)\.xlsx$", n):
                colored.append(finfo(p))
    backups = [finfo(p) for p in sorted(glob.glob(os.path.join(folder, "backups", "*.xlsx")), reverse=True)]
    cue_sheets = [finfo(p) for p in sorted(glob.glob(os.path.join(folder, CUE_DIR, "*.xlsx")) + glob.glob(os.path.join(folder, CUE_DIR, "*.csv")),
                                           key=os.path.getmtime, reverse=True) if not os.path.basename(p).startswith("~$")]
    if st["scenes_name"]:                   # rebuild the scene file you already use
        default_out = os.path.join(folder, "output", st["scenes_name"])
    else:
        default_out = os.path.join(folder, "output", f"{output_name(folder).removesuffix(' Mic Plot')} scenes.CLF")
    return dict(status=st, plot=finfo(plot) if plot else None,
                show=finfo(named(st["show_name"])) if os.path.exists(named(st["show_name"])) else None,
                script=finfo(named(st["script_name"])) if os.path.exists(named(st["script_name"])) else None,
                settings=finfo(named("show_settings.py")) if os.path.exists(named("show_settings.py")) else None,
                clfs=sorted(clfs, key=lambda c: c["path"]), colored=colored, backups=backups, cue_sheets=cue_sheets,
                default_out=rel(default_out), excel_open=bool(glob.glob(os.path.join(folder, "~$*"))))


# ------------------------------------------------------------------ prefs (dashboard layout, build options)
def load_prefs():
    try:
        with open(PREFS, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


# ------------------------------------------------------------------ actions
def act_new_show(a):
    name = a.get("name", "").strip()
    if not name or re.search(r'[/\\:]', name) or name.startswith("."):
        return False, "give the show a name (no / or :)"
    chans = a.get("channels", "").strip()
    if not re.fullmatch(r"\d+(-\d+)?(\s*,\s*\d+(-\d+)?)*", chans):
        return False, "channels should look like 1-16 or 1-15,17,18"
    args = ["new_show.py", name, "--channels", chans]
    mics = a.get("mic_numbers", "").strip()
    if mics:
        args += ["--mic-numbers", mics]
    ok, out = run(args)
    if not ok:
        return ok, out
    folder = os.path.join(HERE, "shows", name)
    notes = [out]
    first = str(a.get("first_scene", "")).strip()
    if first and first != "100":
        vals = settings_io.read(os.path.join(folder, "show_settings.py"))["values"]
        vals["FIRST_SCENE"] = int(first)
        settings_io.write(os.path.join(folder, "show_settings.py"), vals)
        notes.append(f"first QL scene: {first}")
    plot = plot_io.find_plot(folder)
    scenes, cast = a.get("scenes") or [], a.get("cast") or []
    if scenes or cast:
        d = plot_io.read(plot)
        idx = {c["kind"]: i for i, c in enumerate(d["columns"])}
        rows = []
        for s in scenes:
            r = [""] * len(d["columns"])
            r[idx["act"]], r[idx["scene"]], r[idx["page"]] = str(s.get("act", "")), s.get("title", ""), s.get("page", "")
            rows.append(r)
        d["rows"], d["cast"] = rows, cast
        plot_io.write(plot, d)
        notes.append(f"{len(scenes)} scenes and {len(cast)} cast members put in the PLOT INPUT")
    if a.get("colored"):
        src = inside(a["colored"])
        if os.path.dirname(src) != INCOMING:
            raise ValueError("upload the colored plot first")
        dst = os.path.join(folder, os.path.basename(src))
        shutil.move(src, dst)
        ok, o = run(["plot_to_input.py", dst, "--out", plot])
        notes.append(o)
        if not ok:
            return False, "\n".join(notes)
    cue_sheet = None
    if a.get("cues"):              # a cue sheet given in the new-show steps: kept for the import review
        src = inside(a["cues"])
        if os.path.dirname(src) != INCOMING:
            raise ValueError("upload the cue sheet first")
        os.makedirs(os.path.join(folder, CUE_DIR), exist_ok=True)
        cue_sheet = os.path.join(folder, CUE_DIR, os.path.basename(src))
        shutil.move(src, cue_sheet)
        cue_sheet = rel(cue_sheet)
    return True, dict(out="\n".join(notes), show=rel(folder), cue_sheet=cue_sheet)


def act_plot_save(a):
    folder = show_dir(a)
    path = plot_io.find_plot(folder) or os.path.join(folder, f"{os.path.basename(folder)} - PLOT INPUT.xlsx")
    bak = plot_io.write(path, a, a.get("mtime"))
    res = plot_io.analyze(folder)
    msg = "Saved the PLOT INPUT" + (" (the old version is in backups/)" if bak else "")
    return True, dict(out=msg, mtime=os.path.getmtime(path), check=res.get("error") or "")


def act_settings_save(a):
    settings_io.write(os.path.join(show_dir(a), "show_settings.py"), a["values"])
    return True, "Saved the settings. Make the sheets again to use them."


def act_settings_text(a):
    p = os.path.join(show_dir(a), "show_settings.py")
    tmp = p + ".checking"
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.write(a.get("text", ""))
    try:
        settings_io.run_file(tmp)
    except ValueError as e:
        return False, f"NOT saved - there's a problem in the file:\n{e}"
    finally:
        os.remove(tmp)
    with open(p, "w", encoding="utf-8") as fh:
        fh.write(a.get("text", ""))
    return True, "Saved show_settings.py"


def sheets(folder, clean=False):
    plot = plot_io.find_plot(folder)
    if not plot:
        return False, "this show has no PLOT INPUT yet"
    ok, out = run(["make_sheets.py", plot] + (["--no-keep"] if clean else []))
    if ok and glob.glob(os.path.join(folder, "~$*")):
        out += "\n\nExcel has a file from this show open: close it and open it again to see the new version."
    return ok, out


def build(folder, out="", base=""):
    st = plot_io.file_status(folder)
    script = os.path.join(folder, st["script_name"])
    if not os.path.exists(script):
        return False, "make the sheets first: there's no SCRIPT INPUT yet"
    out = out.strip() or files(folder)["default_out"]
    if not out.lower().endswith(".clf"):
        out += ".CLF"
    args = ["mic_plot_to_clf.py", "build", script, "--out", inside(out)]
    if base:
        b = inside(base)
        if os.path.abspath(b) == os.path.abspath(inside(out)):
            return False, "the output can't be the same file as the base file"
        args += ["--base", b]
    ok, text = run(args)
    if ok:
        try:
            quick.archive(folder, inside(out))       # keep this version in the scene file history
        except Exception as e:
            text += f"\n(couldn't keep a copy in the scene file history: {e})"
    return ok, text


def act_sheets(a):
    return sheets(show_dir(a), a.get("clean"))


def act_build(a):
    return build(show_dir(a), a.get("out", ""), a.get("base", ""))


def act_run_all(a):
    folder = show_dir(a)
    steps = []
    ok, out = sheets(folder, a.get("clean"))
    steps.append(dict(step="Make the sheets", ok=ok, out=out))
    if ok:
        ok, out = build(folder, a.get("out", ""), a.get("base", ""))
        steps.append(dict(step="Make the board scenes", ok=ok, out=out))
    return ok, dict(out="\n\n".join(f"== {s['step']}: {'done' if s['ok'] else 'FAILED'}\n{s['out']}" for s in steps),
                    steps=steps)


def act_inspect(a):
    return run(["mic_plot_to_clf.py", "inspect", inside(a["clf"]), "--channels", a.get("channels") or "1-32"])


def act_example(a):
    return run([os.path.join("examples", "build_example.py")])


def act_open(a):
    p = inside(a["path"])
    if not os.path.exists(p):
        return False, "that file doesn't exist yet"
    subprocess.run(["open", "-R", p] if a.get("reveal") else ["open", p])
    return True, ""


def act_upload(a):
    kind = a.get("kind")
    name = os.path.basename(a.get("name", "")).strip()
    if kind not in UPLOAD_TYPES or not name.lower().endswith(UPLOAD_TYPES[kind]) or name.startswith((".", "~$")):
        return False, f"that file type can't go here (use {' or '.join(UPLOAD_TYPES.get(kind, ('?',)))})"
    if kind == "plot" and re.search(r" - (PLOT INPUT|SHOW|SCRIPT INPUT)\.xlsx$", name):
        return False, "that's one of the app's own sheets, not a colored mic plot"
    data = base64.b64decode(a.get("data", ""))
    if len(data) > MAX_UPLOAD:
        return False, "that file is too big"
    if a.get("show"):
        folder = show_dir(a)
        dest = os.path.join(folder, "board files") if kind == "board" else os.path.join(folder, CUE_DIR) if kind == "cues" else folder
    else:
        dest = INCOMING
    os.makedirs(dest, exist_ok=True)
    p = os.path.join(dest, name)
    if os.path.exists(p):
        root, ext = os.path.splitext(name)
        p = os.path.join(dest, f"{root} {time.strftime('%Y-%m-%d %H%M%S')}{ext}")
    with open(p, "wb") as f:
        f.write(data)
    return True, dict(out=f"Saved {rel(p)}", path=rel(p))


def act_draft(a):
    folder = show_dir(a)
    colored = inside(a["colored"])
    plot = plot_io.find_plot(folder) or os.path.join(folder, f"{os.path.basename(folder)} - PLOT INPUT.xlsx")
    if os.path.exists(plot) and plot_io.excel_has(plot):
        return False, "Excel has the PLOT INPUT open. Close it first."
    bak = plot_io.backup(plot) if os.path.exists(plot) else None
    ok, out = run(["plot_to_input.py", colored, "--out", plot])
    if bak:
        out += f"\n(the old PLOT INPUT is in backups/: {os.path.basename(bak)})"
    return ok, out


def act_restore(a):
    folder = show_dir(a)
    src = inside(a["backup"])
    if os.path.dirname(src) != os.path.join(folder, "backups"):
        raise ValueError("not a backup of this show")
    plot = plot_io.find_plot(folder) or os.path.join(folder, f"{os.path.basename(folder)} - PLOT INPUT.xlsx")
    if plot_io.excel_has(plot):
        return False, "Excel has the PLOT INPUT open. Close it first."
    bak = plot_io.backup(plot) if os.path.exists(plot) else None
    shutil.copy2(src, plot)
    os.utime(plot)
    return True, f"Restored {os.path.basename(src)}" + (" (the version it replaced is in backups/ too)" if bak else "")


def act_prefs(a):
    p = load_prefs()
    p.update(a.get("prefs", {}))
    with open(PREFS, "w", encoding="utf-8") as f:
        json.dump(p, f, indent=1)
    return True, ""


def quick_view(folder):
    """the Quick changes tab: board steps + each scene's editable text"""
    st = quick.status(folder)
    plot = plot_io.find_plot(folder)
    if plot:
        d = plot_io.read(plot)
        first = settings_io.run_file(os.path.join(folder, "show_settings.py"))["FIRST_SCENE"]
        nums = quick.numbers(d, first)
        idx = {c["kind"]: i for i, c in enumerate(d["columns"]) if c["kind"] != "ch"}
        get = lambda r, k: r[idx[k]] if k in idx else ""
        st["rows"] = [dict(n=n, title=get(r, "scene"), page=get(r, "page"), cue=get(r, "cue"), sq=get(r, "sq"), pq=get(r, "pq"),
                           notes=get(r, "notes"), mics={str(c["ch"]): r[i] for i, c in enumerate(d["columns"]) if c["kind"] == "ch"})
                      for n, r in zip(nums, d["rows"]) if n is not None]
        st["mtime"] = d["mtime"]
        st["show_notes"] = d["show_notes"]
    return st


def remake(folder, a):
    """make the sheets and the board scenes again after a quick change"""
    ok, out = sheets(folder)
    if ok:
        ok, out2 = build(folder, a.get("out", ""), a.get("base", ""))
        out += "\n" + out2
    return ok, out


def act_quick_edit(a):
    folder = show_dir(a)
    plot = plot_io.find_plot(folder)
    if plot and plot_io.excel_has(plot):
        return False, "Excel has the PLOT INPUT open. Close it there first."
    try:
        text, bak = quick.edit(folder, a)
    except ValueError as e:
        m = re.match(r"RENUMBER:(\d+):(\d+):(\d+)", str(e))
        if m:
            return False, dict(out=str(e), renumber=dict(count=int(m.group(1)), first=int(m.group(2)), last=int(m.group(3))))
        raise
    ok, out = remake(folder, a)
    return ok, dict(out=text if ok else out, log=out, view=quick_view(folder))


def act_quick_undo(a):
    folder = show_dir(a)
    text = quick.undo(folder)
    ok, out = remake(folder, a)
    return ok, dict(out=f"Undid: {text}" if ok else out, view=quick_view(folder))


def act_quick_byhand(a):
    """you did these scenes' steps on the console by hand (or undo that)"""
    folder = show_dir(a)
    scenes = [int(n) for n in a.get("scenes", [])]
    quick.mark_by_hand(folder, scenes, bool(a.get("done", True)))
    word = "done on the board by hand" if a.get("done", True) else "back to not done"
    return True, dict(out=f"QL {', '.join(map(str, scenes))}: {word}", view=quick_view(folder))


def act_quick_version(a):
    """the scene file history: say one is on the board, pin it, note it, preview it, save a copy"""
    folder = show_dir(a)
    vid, op = a["id"], a.get("op")
    if op == "loaded":
        m = quick.snapshot_from_version(folder, vid, (a.get("loaded") or "").strip() or None)
        return True, dict(out=f"On the board: {m['source']}, since {m['loaded']}", view=quick_view(folder))
    if op == "pin":
        quick.pin(folder, vid, a.get("on", True))
        return True, dict(out="", view=quick_view(folder))
    if op == "note":
        quick.note_version(folder, vid, str(a.get("text", ""))[:300])
        return True, dict(out="", view=quick_view(folder))
    if op == "export":
        e = next(e for e in quick.read_history(folder) if e["id"] == vid)
        d = os.path.join(folder, "output", "old versions")
        os.makedirs(d, exist_ok=True)
        name = re.sub(r"[\\/:]", "-", f"{os.path.splitext(e['label'])[0]} ({e['made']}).CLF")
        p = os.path.join(d, name)
        shutil.copy2(quick.version_file(folder, vid), p)
        return True, dict(out=f"Saved {rel(p)}", path=rel(p))
    if op == "preview":
        an = plot_io.analyze(folder)
        if not an.get("ok"):
            return False, an.get("error", "")
        v = quick.version_file(folder, vid)
        mic = {int(k): x for k, x in an["mic_numbers"].items()}
        out = {}
        cur = quick.scene_file(folder)
        if cur:
            out["to_current"] = quick.summarize(v, cur, an["board"])[0]
            out["steps"], _ = quick.board_steps(quick.compare(v, cur, an["board"]), mic)
        if os.path.exists(quick.snapshot_path(folder)):
            out["vs_board"] = quick.summarize(quick.snapshot_path(folder), v, an["board"])[0]
        clf, offs = quick.C.CLF(v), quick.C.load_offsets()
        out["scenes"] = [dict(n=n, title=quick.scene_state(clf.scene(n), offs, an["board"])["title"]) for n in clf.stored_scenes()]
        return True, out
    return False, "unknown"


def act_quick_snapshot(a):
    """the board matches the current scene file, or: this is the file I loaded (uploaded), on this date"""
    folder = show_dir(a)
    loaded = (a.get("loaded") or "").strip() or None
    if a.get("data"):
        name = os.path.basename(a.get("name", "")).strip()
        if not name.lower().endswith(".clf"):
            return False, "pick a .CLF scene file"
        tmp = os.path.join(folder, quick.SNAP_DIR, "picked.CLF")
        os.makedirs(os.path.dirname(tmp), exist_ok=True)
        with open(tmp, "wb") as f:
            f.write(base64.b64decode(a["data"]))
        if a.get("mtime"):
            os.utime(tmp, (float(a["mtime"]), float(a["mtime"])))
        try:
            m = quick.take_snapshot(folder, tmp, loaded, name)
        finally:
            os.remove(tmp)
    else:
        m = quick.take_snapshot(folder, None, loaded)
    msg = f"Board snapshot: {m['source']} (scenes {m['scenes']}), on the board since {m['loaded']}."
    return True, dict(out=msg, view=quick_view(folder))


def cue_sheet_path(folder, a):
    p = inside(a["sheet"])
    if os.path.dirname(p) != os.path.join(folder, CUE_DIR):
        raise ValueError("not one of this show's cue sheets")
    return p


def act_cues_preview(a):
    """where each cue of a cue sheet would go, and what would change in the PLOT INPUT"""
    folder = show_dir(a)
    p = cues_import.plan(folder, cue_sheet_path(folder, a), a.get("moves") or {})
    return True, dict(out="", cues=p["cues"], changes=p["changes"], scenes=p["scenes"])


def act_cues_apply(a):
    folder = show_dir(a)
    plot = plot_io.find_plot(folder)
    if plot and plot_io.excel_has(plot):
        return False, "Excel has the PLOT INPUT open. Close it there first."
    p, bak = cues_import.write(folder, cue_sheet_path(folder, a), a.get("moves") or {})
    ok, out = remake(folder, a)
    n = sum(1 for c in p["cues"] if c.get("n") is not None)
    return ok, dict(out=f"Put {n} cues in ({len(p['changes'])} scenes changed); the sheets and board scenes are made again." if ok else out)


# ------------------------------------------------------------------ MIDI / OSC (live.py)
HUB = [None]
_SCENES = {}


def scene_info(show, ql):
    """the details outgoing messages can use for one scene: {ql} {index} {title} {page} {cue} {sq} {pq}"""
    try:
        folder = inside(show)
        plot = plot_io.find_plot(folder)
        key = (folder, os.path.getmtime(plot))
        if _SCENES.get(folder, (None,))[0] != key:
            _SCENES[folder] = (key, plot_io.analyze(folder))
        a = _SCENES[folder][1]
        k, s = next((k, s) for k, s in enumerate(a["scenes"]) if s["n"] == int(ql))
    except Exception:
        return {}
    first = lambda typ: next((re.sub(r"^\D*", "", m.group(1)) for t in s["cue"] + s["extra"]
                              for m in [re.match(rf"^{typ}\s*([\d.]+)", t, re.I)] if m), "")
    return dict(ql=s["n"], index=k + 1, title=s["title"], page=s["page"], cue=(s["cue"] or [""])[0], sq=first("SQ"), pq=first("PQ"))


def hub():
    if HUB[0] is None:
        HUB[0] = live.Hub(scene_info)
    return HUB[0]


def act_live_save(a):
    hub().save(a["config"])
    return True, dict(out="Saved the connections", state=hub().state())


def act_live_event(a):
    """Show mode moved (or GO / next / back): send what the outgoing rules say"""
    sent = hub().event(a)
    return True, dict(out="", sent=sent)


def act_live_test(a):
    r = hub().test(a)
    return r == "sent", r


def act_live_learn(a):
    hub().learn = None if a.get("cancel") else (a.get("conn") or "*")
    return True, dict(out="", learning=hub().learn)


def act_notes_save(a):
    """replace the show notes (PLOT INPUT > Show notes tab), then remake the sheets so they show up"""
    folder = show_dir(a)
    plot = plot_io.find_plot(folder)
    if not plot:
        return False, "this show has no PLOT INPUT yet"
    if plot_io.excel_has(plot):
        return False, "Excel has the PLOT INPUT open. Close it there first."
    notes = []
    for n in a.get("notes", []):
        if not str(n.get("note", "")).strip():
            continue
        for k in ("from", "to", "ch"):
            v = str(n.get(k, "")).strip()
            if v and not v.isdigit():
                return False, f"'{v}' isn't a number ({k})"
        notes.append({k: str(n.get(k, "")).strip() for k in plot_io.NOTE_COLS})
    d = plot_io.read(plot)
    d["show_notes"] = notes
    plot_io.write(plot, d, d["mtime"])
    if a.get("log"):
        quick.log(folder, a["log"])
    ok, out = sheets(folder)
    return ok, dict(out="Saved the show notes" if ok else out, notes=notes_raw(folder))


def notes_raw(folder):
    plot = plot_io.find_plot(folder)
    return plot_io.read(plot)["show_notes"] if plot else []


# ------------------------------------------------------------------ script follow (follow/), only when switched on
# Switched off (the default), nothing of it is imported or started, the page doesn't load follow.js, and Show mode
# is exactly as it was. Its settings are in follow.json (your rig; not in git).
FOLLOW_CFG = os.path.join(HERE, "follow.json")
FOLLOWER = [None]
FOLLOW_LISTENERS = []
FOLLOW_LOCK = threading.Lock()


def follow_enabled():
    try:
        with open(FOLLOW_CFG, encoding="utf-8") as f:
            return bool(json.load(f).get("enabled"))
    except (OSError, ValueError):
        return False


def follow_push(msg):
    with FOLLOW_LOCK:
        for q in list(FOLLOW_LISTENERS):
            if q.qsize() < 500:
                q.put(msg)


def follower():
    if not follow_enabled():
        raise ValueError("Script follow is switched off")
    if FOLLOWER[0] is None:
        from follow import core
        FOLLOWER[0] = core.Follower(follow_push)
    return FOLLOWER[0]


def act_follow_enable(a):
    from follow import core
    c = core.load_config()
    c["enabled"] = bool(a.get("on"))
    if not c["enabled"] and FOLLOWER[0]:
        FOLLOWER[0].stop()
        FOLLOWER[0] = None
    core.save_config(c)
    return True, dict(out="Script follow is " + ("on" if c["enabled"] else "off: none of it runs"), enabled=c["enabled"])


def follow_shows():
    try:
        with open(FOLLOW_CFG, encoding="utf-8") as f:
            c = json.load(f)
        return sorted(k for k, v in c.get("shows", {}).items() if v), c.get("link", "following")
    except (OSError, ValueError):
        return [], "following"


def act_follow_show(a):
    """script follow on / off for one show (on top of the overall switch)"""
    from follow import core
    show_dir(a)
    c = core.load_config()
    c.setdefault("shows", {})[a["show"]] = bool(a.get("on"))
    f = FOLLOWER[0]
    if not a.get("on") and f and f.running and f.folder == inside(a["show"]):
        f.stop()
    core.save_config(c)
    return True, dict(out=("Script follow is on for this show" if a.get("on") else "Script follow is off for this show"),
                      shows=sorted(k for k, v in c["shows"].items() if v))


def act_follow_save(a):
    from follow import core
    c = a["config"]
    c["enabled"] = follow_enabled()
    c["shows"] = core.load_config().get("shows", {})       # set with the per-show switch, not here
    if c.get("mode") not in core.MODES or c.get("combine") not in core.COMBINE:
        return False, "unknown mode"
    core.save_config(c)
    f = FOLLOWER[0]
    if f:
        f.cfg = core.load_config()
    return True, dict(out="Saved" + (" (restart following to use the new recognizers)" if f and f.running else ""))


def act_follow_start(a):
    folder = show_dir(a)
    if a["show"] not in follow_shows()[0]:
        return False, "Script follow is off for this show: switch it on for this show first (Script follow page)"
    scenes = plot_io.analyze(folder).get("scenes", [])
    follower().start(folder, scenes)
    return True, dict(out="Following", state=follower().state())


def act_follow_stop(a):
    if FOLLOWER[0]:
        FOLLOWER[0].stop()
    return True, dict(out="Stopped following")


def act_follow_say(a):
    follower().heard_text("typed", str(a.get("text", "")), bool(a.get("final", True)))
    return True, dict(out="")


def act_follow_set(a):
    follower().set_pos(int(a["word"]))
    return True, dict(out="")


def act_follow_go(a):
    f = FOLLOWER[0]
    if not (f and f.running):
        return True, dict(out="")
    return True, dict(out="", result=f.operator_go(a.get("kind", "GO"), str(a.get("num", ""))))


def act_follow_anchor(a):
    f = follower()
    if not f.script:
        return False, "start following first"
    w = a.get("word")
    f.anchor_set(a["kind"], str(a["num"]), None if w is None else int(w), a.get("label", ""))
    return True, dict(out="Saved where the cue goes", anchors=f.anchors)


def act_follow_script(a):
    """put a script (.txt / .docx) in the show's script folder; an older one moves to script/old"""
    folder = show_dir(a)
    name = os.path.basename(a.get("name", "")).strip()
    if not name.lower().endswith((".txt", ".docx")) or name.startswith((".", "~$")):
        return False, "a script has to be a .txt or a Word .docx file"
    data = base64.b64decode(a.get("data", ""))
    if len(data) > MAX_UPLOAD:
        return False, "that file is too big"
    d = os.path.join(folder, "script")
    os.makedirs(os.path.join(d, "old"), exist_ok=True)
    for n in os.listdir(d):
        if n.lower().endswith((".txt", ".docx")):
            shutil.move(os.path.join(d, n), os.path.join(d, "old", f"{time.strftime('%Y-%m-%d %H%M%S')} {n}"))
    with open(os.path.join(d, name), "wb") as f:
        f.write(data)
    return True, dict(out=f"Saved the script ({name})")


def follow_script_view(folder):
    from follow import core, script as fscript
    s = fscript.load(folder)
    if not s:
        return dict(missing=True)
    f = FOLLOWER[0]
    if f and f.running and f.folder == folder:
        anchors = f.anchors
    else:
        anchors = core.place_anchors(folder, s, plot_io.analyze(folder).get("scenes", []))
    return dict(s.to_json(), anchors=anchors)


ACTIONS = dict(new_show=act_new_show, plot_save=act_plot_save, settings_save=act_settings_save,
               settings_text=act_settings_text, sheets=act_sheets, build=act_build, run_all=act_run_all,
               inspect=act_inspect, example=act_example, open=act_open, upload=act_upload, draft=act_draft,
               restore=act_restore, prefs=act_prefs, quick_edit=act_quick_edit, quick_undo=act_quick_undo,
               quick_snapshot=act_quick_snapshot, quick_byhand=act_quick_byhand, quick_version=act_quick_version, notes_save=act_notes_save, cues_preview=act_cues_preview,
               cues_apply=act_cues_apply, live_save=act_live_save, live_event=act_live_event, live_test=act_live_test,
               live_learn=act_live_learn, follow_enable=act_follow_enable, follow_save=act_follow_save,
               follow_start=act_follow_start, follow_stop=act_follow_stop, follow_say=act_follow_say, follow_set=act_follow_set,
               follow_go=act_follow_go, follow_anchor=act_follow_anchor, follow_script=act_follow_script,
               follow_show=act_follow_show)

DOCS = {"Start here": "README.md", "The app": "docs/APP.md", "PLOT INPUT": "docs/PLOT_INPUT.md", "Settings": "docs/SETTINGS.md",
        "SHOW sheet": "docs/SHOW_SHEET.md", "Board scenes": "docs/BOARD.md", "MIDI & OSC": "docs/LIVE.md", "Script follow": "docs/FOLLOW.md", "How it works": "docs/HOW_IT_WORKS.md"}
STATIC = {"/app.js": "application/javascript", "/editor.js": "application/javascript",
          "/settings.js": "application/javascript", "/run.js": "application/javascript", "/print.js": "application/javascript", "/quick.js": "application/javascript", "/notes.js": "application/javascript", "/runsheet.js": "application/javascript", "/cues.js": "application/javascript", "/live.js": "application/javascript", "/showopts.js": "application/javascript", "/follow.js": "application/javascript",
          "/app.css": "text/css"}


def get(path, q):
    if path == "/api/shows":
        return dict(shows=show_folders(), prefs=load_prefs())
    if path == "/api/dash":
        folder = show_dir(q)
        b = quick.status(folder)
        board = {k: b.get(k) for k in ("snapshot", "major", "minor", "tip", "scene_file", "history", "current_version")}
        return dict(analysis=plot_io.analyze(folder), files=files(folder), board=board)
    if path == "/api/files":
        return files(show_dir(q))
    if path == "/api/plot":
        folder = show_dir(q)
        plot = plot_io.find_plot(folder)
        if not plot:
            return dict(missing=True)
        d = plot_io.read(plot)
        d["path"] = rel(d["path"])
        try:
            d["first"] = settings_io.run_file(os.path.join(folder, "show_settings.py"))["FIRST_SCENE"]
        except ValueError:
            d["first"] = 100
        return d
    if path == "/api/settings":
        folder = show_dir(q)
        p = os.path.join(folder, "show_settings.py")
        try:
            d = settings_io.read(p)
        except ValueError as e:
            with open(p, encoding="utf-8") as f:
                d = dict(error=str(e), text=f.read())
        found = glob.glob(os.path.join(folder, "**", "*.[cC][lL][fF]"), recursive=True)
        d["board_files"] = sorted(os.path.relpath(x, folder) for x in found
                                  if "reference files" not in x and os.sep + "output" + os.sep not in x)
        return d
    if path == "/api/live/state":
        return hub().state()
    if path == "/api/follow/config":
        from follow import core
        c = core.load_config()
        return dict(config=c, kinds=core.kinds(), available=core.availability(c), enabled=c["enabled"],
                    combine=core.COMBINE, slots=core.SLOTS, modes=core.MODES)
    if path == "/api/follow/devices":
        from follow import audio
        return dict(devices=audio.devices())
    if path == "/api/follow/state":
        f = FOLLOWER[0]
        return f.state() if f else dict(running=False)
    if path == "/api/follow/script":
        return follow_script_view(show_dir(q))
    if path == "/api/notes":
        return dict(notes=notes_raw(show_dir(q)))
    if path == "/api/quick":
        return quick_view(show_dir(q))
    if path == "/api/doc":
        if q.get("name") not in DOCS:
            raise ValueError("no such doc")
        with open(os.path.join(HERE, DOCS[q["name"]]), encoding="utf-8") as f:
            return dict(text=f.read())
    raise KeyError(path)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json"):
        data = body.encode() if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype if ctype.startswith("image/") else ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def ok_token(self):
        if self.headers.get("X-Token") != TOKEN:
            self.send(403, json.dumps(dict(ok=False, out="not allowed")))
            return False
        return True

    def live_stream(self, u):
        """what the MIDI / OSC hub does, pushed to the page as it happens (server-sent events)"""
        if parse_qs(u.query).get("t", [""])[0] != TOKEN:
            return self.send(403, "")
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        q = hub().listen()
        try:
            while True:
                try:
                    msg = q.get(timeout=15)
                    self.wfile.write(f"data: {json.dumps(msg)}\n\n".encode())
                except Exception as e:
                    if not isinstance(e, __import__("queue").Empty):
                        raise
                    self.wfile.write(b": still here\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            hub().unlisten(q)

    def follow_stream(self, u):
        """what the script follower does, pushed to the page (server-sent events)"""
        if parse_qs(u.query).get("t", [""])[0] != TOKEN or not follow_enabled():
            return self.send(403, "")
        import queue
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        q = queue.Queue()
        with FOLLOW_LOCK:
            FOLLOW_LISTENERS.append(q)
        try:
            while True:
                try:
                    msg = q.get(timeout=15)
                    self.wfile.write(f"data: {json.dumps(msg)}\n\n".encode())
                except queue.Empty:
                    self.wfile.write(b": still here\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            with FOLLOW_LOCK:
                FOLLOW_LISTENERS.remove(q)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/api/live/stream":
            return self.live_stream(u)
        if u.path == "/api/follow/stream":
            return self.follow_stream(u)
        if u.path == "/":
            with open(os.path.join(APP, "index.html"), encoding="utf-8") as f:
                page = f.read().replace("__TOKEN__", TOKEN)
            # script follow's page code is only loaded when it's switched on
            if follow_enabled():
                shows, link = follow_shows()
                page = page.replace("<!--FOLLOW-->", f"<script>var FOLLOW_SHOWS = {json.dumps(shows)}; var FOLLOW_LINK = {json.dumps(link)};</script>"
                                                     '<script src="follow.js"></script>')
            else:
                page = page.replace("<!--FOLLOW-->", "")
            return self.send(200, page, "text/html")
        if u.path.startswith("/docs/images/"):      # screenshots in the help pages
            p = os.path.join(HERE, "docs", "images", os.path.basename(u.path))
            if p.endswith(".png") and os.path.exists(p):
                with open(p, "rb") as f:
                    return self.send(200, f.read(), "image/png")
            return self.send(404, "")
        if u.path in STATIC:
            with open(os.path.join(APP, u.path[1:]), encoding="utf-8") as f:
                return self.send(200, f.read(), STATIC[u.path])
        if not self.ok_token():
            return
        if u.path == "/api/ping":
            page_seen(parse_qs(u.query).get("id", ["?"])[0])
            return self.send(200, json.dumps(dict(ok=True)))
        try:
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            self.send(200, json.dumps(get(u.path, q)))
        except KeyError:
            self.send(404, json.dumps(dict(ok=False, out="not found")))
        except Exception as e:
            self.send(400, json.dumps(dict(ok=False, out=f"{e}")))

    def do_POST(self):
        u = urlparse(self.path)
        if u.path == "/api/bye":             # sent by the page as it closes (a beacon can't set headers)
            q = parse_qs(u.query)
            if q.get("t", [""])[0] == TOKEN:
                page_gone(q.get("id", ["?"])[0])
            return self.send(200, "{}")
        if not self.ok_token():
            return
        try:
            n = int(self.headers.get("Content-Length", 0))
            if n > MAX_UPLOAD * 2:
                raise ValueError("too big")
            a = json.loads(self.rfile.read(n) or b"{}")
            fn = ACTIONS[urlparse(self.path).path.rsplit("/", 1)[-1]]
            ok, out = fn(a)
            body = dict(out.items(), ok=ok) if isinstance(out, dict) else dict(ok=ok, out=out)
            self.send(200, json.dumps(body))
        except Exception as e:
            msg = str(e) if isinstance(e, ValueError) else f"{type(e).__name__}: {e}"
            self.send(200, json.dumps(dict(ok=False, out=msg)))


# ------------------------------------------------------------------ stop when the page is closed
# Each open page checks in (/api/ping) every 20 s and says goodbye (/api/bye) when it's closed. When no page
# is open any more, the app stops. A reload is fine: the new page checks in within the grace time. A page that
# vanished without a goodbye (crash) counts as closed after PAGE_TIMEOUT. time.monotonic() doesn't count
# time the Mac is asleep, so waking up the laptop doesn't stop it.
PAGES = {}                     # page id -> last check-in
PAGE_LOCK = threading.Lock()
GRACE = 8                      # seconds after the last page closes (time to reload)
PAGE_TIMEOUT = 180             # background tabs may only check in once a minute
EVER = [False]                 # stop only after a page has been open at least once
CLOSED_AT = [None]


def page_seen(pid):
    with PAGE_LOCK:
        PAGES[pid] = time.monotonic()
        EVER[0] = True
        CLOSED_AT[0] = None


def page_gone(pid):
    with PAGE_LOCK:
        PAGES.pop(pid, None)
        if not PAGES:
            CLOSED_AT[0] = time.monotonic()


def watch(srv):
    while True:
        time.sleep(2)
        now = time.monotonic()
        with PAGE_LOCK:
            for pid, t in list(PAGES.items()):
                if now - t > PAGE_TIMEOUT:
                    PAGES.pop(pid)
                    if not PAGES:
                        CLOSED_AT[0] = now
            done = EVER[0] and not PAGES and CLOSED_AT[0] is not None and now - CLOSED_AT[0] > GRACE
        if done:
            if FOLLOWER[0]:
                FOLLOWER[0].stop()
            print("\nThe app's page was closed, so the app stopped. To start it again, double-click Mic Plot Tools.command "
                  "(or run python3 gui.py).", flush=True)
            srv.shutdown()
            return


def free_port():
    for port in range(8765, 8800):
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", port)) != 0:
                return port
    return 0


def main():
    port = free_port()
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    url = f"http://127.0.0.1:{srv.server_port}/"
    print(f"Mic Plot Tools is running at {url}\nLeave this window open while you use it. It stops by itself when you close "
          f"the app's page (or close this window / press Ctrl-C).", flush=True)
    if "--no-browser" not in sys.argv:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    if "--keep-running" not in sys.argv:
        threading.Thread(target=watch, args=(srv,), daemon=True).start()
    try:
        threading.Thread(target=hub, daemon=True).start()     # open the MIDI / OSC connections, if any are set up
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if FOLLOWER[0]:
            FOLLOWER[0].stop()             # stops the audio input and the recognizers


if __name__ == "__main__":
    main()
