"""The follower: audio in -> recognizers -> where we are in the script -> what the page shows (and, only if
you choose, moving Show mode / sending cues).

Settings live in follow.json in the tools folder (your rig: which recognizers, servers, inputs; not in git).
The app imports this only when script follow is switched on; switched off, none of it runs.

How several recognizers are combined (only ways that make sense):
  single          one recognizer.
  fast_confirm    a streaming one moves the place right away (shown as "probably here"); a slower, more accurate
                  one confirms or corrects it. If the slow one goes quiet, the fast one carries on alone.
  speech_singing  one recognizer for spoken lines, another for sung ones (the script says which are sung).
  vote            2–3 run on the same audio; their evidence is added up, and how many agree shows as confidence.
  compare         one leads; the others are only shown next to it, to see which works best (rehearsals).
On top of any of these: the script check (align, scenario 2), and the deciders (meaning / small LLM).
"""
import json, os, re, shutil, subprocess, threading, time, urllib.request

from . import decider, engines, script as scr, tracker
from . import audio as au

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG = os.path.join(HERE, "follow.json")
MODES = ["watch", "verify", "advance", "advance_send"]
COMBINE = ["single", "fast_confirm", "speech_singing", "vote", "compare"]
SLOTS = dict(single=["main"], fast_confirm=["fast", "confirm"], speech_singing=["speech", "singing"],
             vote=["vote"], compare=["main", "others"])

DEFAULT = dict(
    enabled=False,
    mode="verify",              # watch: just show the place / verify: say when each GO is due and if you're late /
                                # advance: move Show mode at the GO (no sending) / advance_send: and send (needs 📤 Send on too)
    combine="single",
    slots=dict(main="apple", fast="apple", confirm="whisper", speech="apple", singing="whisper", vote=["apple", "whisper"], others=["whisper"]),
    engines=[
        dict(id="typed", kind="typed", name="Typed / simulated"),
        dict(id="apple", kind="apple", name="Apple on-device", hints=True, on_device=True, fallback=""),
        dict(id="whisper", kind="whisper", name="Whisper turbo (Mac)", model="mlx-community/whisper-large-v3-turbo", hints=True, every=0.5, seconds=6, fallback="apple"),
        dict(id="parakeet", kind="parakeet", name="Parakeet (Mac)", model="mlx-community/parakeet-tdt-0.6b-v2", every=0.6, seconds=6, fallback=""),
        dict(id="vosk", kind="vosk", name="Vosk, script words only", model="follow/models/vosk-model-en-us-0.22-lgraph", hints=True, fallback=""),
        dict(id="ws", kind="remote", name="Workstation (NVIDIA)", url="http://workstation.local:8000/v1", model="large-v3", hints=True, every=0.8, seconds=6, timeout=3, fallback="whisper"),
        dict(id="align", kind="align", name="Script check (wav2vec2)", model="facebook/wav2vec2-base-960h", url="", span=6, every=0.5, seconds=4, fallback=""),
        dict(id="band", kind="band", name="Band follower (planned)"),
    ],
    align=dict(on=False, engine="align", weight=1.0),
    meaning=dict(on=False, url="", model="all-MiniLM-L6-v2", min=0.6, every=1.5),
    llm=dict(on=False, url="http://127.0.0.1:11434/v1", model="qwen2.5:3b", every=3.0, weight=2.5, timeout=4),
    audio=dict(source="input", device="0", channel=0, file="", record=False,
               band_on=False, band_device="0", band_channel=0),
    tracking=dict(ahead=250, back=60, hint_lines=6),
    verify=dict(late_after=1.5, advance_min_conf=0.75, advance_delay=0.0),
    script=dict(auto_anchors=True),
    local=dict(on=True, port=8790),      # the local model server: started only while following needs it
    link="following",                    # Show mode's live link to the follower: "following" (only then) or "always"
    shows={},                            # per show: {show folder: True} = script follow is used in this show
)


def load_config():
    c = json.loads(json.dumps(DEFAULT))
    try:
        with open(CONFIG, encoding="utf-8") as f:
            saved = json.load(f)
    except (OSError, ValueError):
        return c
    for k, v in saved.items():
        if isinstance(v, dict) and isinstance(c.get(k), dict):
            c[k].update(v)
        else:
            c[k] = v
    known = {e["id"] for e in c["engines"]}
    for e in DEFAULT["engines"]:           # recognizer kinds added in a later version show up too
        if e["id"] not in known and not any(x["kind"] == e["kind"] for x in c["engines"]):
            c["engines"].append(e)
    return c


def save_config(c):
    tmp = CONFIG + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(c, f, indent=1)
    os.replace(tmp, CONFIG)


def kinds():
    out = {}
    for k, v in engines.KINDS.items():
        out[k] = dict(v)
    return out


def availability(cfg):
    out = {}
    for e in cfg["engines"]:
        try:
            ok, why = engines.make(e).check()
        except Exception as x:
            ok, why = False, str(x)
        out[e["id"]] = dict(ok=ok, why=why)
    return out


# ------------------------------------------------------------------ cue places in the script
QUOTE = re.compile(r"[\"“]\s*(?:\.\.\.|…)?\s*([^\"”]{6,}?)\s*(?:\.\.\.|…)?\s*[\"”]")


def anchors_file(folder):
    return os.path.join(folder, "script", "anchors.json")


def place_anchors(folder, s, scenes):
    """where each GO (and SQ / PQ with a quote) goes: marks in the script, places you set by hand, then the quotes
    in the plot's cues ("...if only you knew") found near the scene's page."""
    out, have = [], set()
    for a in s.anchors:                                       # {GO 237} in the script
        out.append(dict(a, how="script"))
        have.add((a["kind"], a["num"]))
    try:
        with open(anchors_file(folder), encoding="utf-8") as f:
            manual = json.load(f)
    except (OSError, ValueError):
        manual = {}
    for key, m in manual.items():                             # placed by hand in the app
        kind, num = key.split(" ", 1)
        if (kind, num) in have:
            continue
        w = m.get("word", -1)
        ctxw = m.get("context") or []
        if ctxw and (w >= len(s.words) or [x["w"] for x in s.words[max(0, w - len(ctxw) + 1):w + 1]] != ctxw):
            at, sc = s.find(" ".join(ctxw))                   # the script changed: find the same words again
            w = at if at is not None and sc > 0.8 else -1
        if 0 <= w < len(s.words):
            out.append(dict(kind=kind, num=num, label=m.get("label", ""), word=w, how="by hand"))
            have.add((kind, num))
    lo = 0
    for sc in scenes:
        texts = [("GO", str(sc["n"]), t) for t in sc.get("cue", [])]
        for t in sc.get("cue", []) + sc.get("extra", []):
            m = re.match(r"^\s*([A-Z]{1,3}Q)\s*([\d.]+)", t)
            if m:
                texts.append((m.group(1), m.group(2), t))
        for kind, num, t in texts:
            if (kind, num) in have:
                continue
            q = QUOTE.search(t)
            if not q:
                continue
            at, score = s.find(q.group(1), page=sc.get("page") or None)
            if at is not None and score >= 0.7:
                out.append(dict(kind=kind, num=num, label=q.group(1), word=at, how=f"found ({int(score * 100)}%)"))
                have.add((kind, num))
    out.sort(key=lambda a: a["word"])
    return out


# ------------------------------------------------------------------ the local model server
class LocalServer:
    """runs follow/worker.py in follow/.venv while following needs a model on this Mac, and Ollama for the
    decider if it isn't already running. Both are stopped again when following stops."""

    def __init__(self):
        self.proc, self.ollama, self.ready, self.port, self.log = None, None, False, 8790, []

    def url(self):
        return f"http://127.0.0.1:{self.port}" if self.ready and self.proc and self.proc.poll() is None else ""

    def start(self, port, preload):
        self.stop()
        self.port, self.ready, self.log = port, False, []
        self.proc = subprocess.Popen([engines.VENV_PY, os.path.join(HERE, "follow", "worker.py"), "--host", "127.0.0.1",
                                      "--port", str(port), "--preload", ",".join(preload)],
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, cwd=HERE)
        threading.Thread(target=self._watch, daemon=True).start()

    def _watch(self):
        for line in self.proc.stdout:
            self.log = (self.log + [line.strip()])[-20:]
            if not self.ready:
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/health", timeout=1) as r:
                        self.ready = json.loads(r.read()).get("ready", False)
                except Exception:
                    pass
        self.ready = False

    def poll_ready(self):
        if self.proc and self.proc.poll() is None and not self.ready:
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/health", timeout=0.5) as r:
                    self.ready = json.loads(r.read()).get("ready", False)
            except Exception:
                pass
        return self.ready

    def start_ollama(self, url):
        if not url.startswith(("http://127.0.0.1:11434", "http://localhost:11434")):
            return
        try:
            urllib.request.urlopen("http://127.0.0.1:11434/api/tags", timeout=0.5)
            return                                   # already running (you started it): leave it alone
        except Exception:
            pass
        exe = shutil.which("ollama") or next((p for p in ("/opt/homebrew/bin/ollama", "/usr/local/bin/ollama") if os.path.exists(p)), None)
        if exe:
            self.ollama = subprocess.Popen([exe, "serve"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def stop(self):
        for p in (self.proc, self.ollama):
            if p and p.poll() is None:
                p.terminate()
                try:
                    p.wait(5)
                except subprocess.TimeoutExpired:
                    p.kill()
        self.proc = self.ollama = None
        self.ready = False

    def status(self):
        running = bool(self.proc and self.proc.poll() is None)
        return dict(running=running, ready=self.ready and running, ollama=bool(self.ollama and self.ollama.poll() is None),
                    log=self.log[-3:])


# ------------------------------------------------------------------ the follower
class Follower:
    def __init__(self, push):
        self.push = push                   # fn(message dict) -> every open page
        self.cfg = load_config()
        self.running, self.folder, self.script = False, None, None
        self.lock = threading.RLock()
        self.engines, self.deciders, self.heard_by, self.extra = {}, {}, {}, {}
        self.wake = threading.Event()
        self.source = None
        self.log, self.session = [], None
        self.last_push = 0.0
        self.local = LocalServer()

    # ---------- start / stop
    def wanted(self):
        """the recognizers this combine mode uses: {slot: [engine ids]}"""
        c, sl = self.cfg, self.cfg["slots"]
        out = {}
        for slot in SLOTS[c["combine"]]:
            v = sl.get(slot)
            out[slot] = [x for x in (v if isinstance(v, list) else [v]) if x]
        if c["align"]["on"]:
            out["align"] = [c["align"]["engine"]]
        return out

    def start(self, folder, scenes):
        self.stop()
        self.cfg = load_config()
        s = scr.load(folder)
        if not s or not s.words:
            raise ValueError("this show has no script yet: add one (a .txt or .docx) in Script follow › Script")
        self.folder, self.script, self.scenes = folder, s, scenes
        self.anchors = place_anchors(folder, s, scenes) if self.cfg["script"].get("auto_anchors", True) else \
            [dict(a, how="script") for a in s.anchors]
        self.passed = set()
        self.due = {}                      # "GO 237" -> when it was due (monotonic) and wall time
        tr = self.cfg["tracking"]
        self.tracker = tracker.Tracker(s, tr["ahead"], tr["back"])
        self.provisional, self.guesses = None, {}
        byid = {e["id"]: e for e in self.cfg["engines"]}
        self.engines, self.heard_by, self.extra, self.problems = {}, {}, {}, []
        need = {i for ids in self.wanted().values() for i in ids} | {"typed"}
        for eid in need:
            if eid not in byid:
                self.problems.append(f"no recognizer called {eid}")
                continue
            self._start_engine(byid[eid])
        self._start_local()
        self.deciders = {}
        for k in ("meaning", "llm"):
            if self.cfg[k].get("on"):
                d = decider.CLASSES[k](self.cfg[k])
                d.start(self)
                self.deciders[k] = d
        if any(engines.KINDS[e.kind]["audio"] for e in self.engines.values()):
            a = self.cfg["audio"]
            rec = ""
            if a.get("record"):
                rec = os.path.join(folder, "script", "recordings", time.strftime("%Y-%m-%d %H.%M.%S") + ".wav")
            self.source = au.Source(a.get("source", "input"), a.get("device", "0"), a.get("channel", 0), a.get("file", ""), rec)
            self.source.listeners.append(self._audio)
            try:
                self.source.start()
            except Exception as e:
                self.problems.append(f"audio: {e}")
        self.session = dict(started=time.strftime("%Y-%m-%d %H:%M:%S"), show=os.path.basename(folder), cues=[])
        self.running = True
        threading.Thread(target=self._loop, daemon=True).start()
        self.publish(force=True)

    def _start_local(self):
        """start the local model server only if a recognizer / helper in use needs it, loading just those models"""
        loc = self.cfg.get("local", {})
        if not loc.get("on", True) or not engines.local_ready():
            return
        need = []
        for e in self.engines.values():
            if e.state != "running":
                continue
            if e.kind in ("whisper", "parakeet"):
                need.append(e.cfg.get("model") or e.default)
            elif e.kind == "align" and not e.cfg.get("url"):
                need.append("align:" + (e.cfg.get("model") or "facebook/wav2vec2-base-960h"))
        if self.cfg["meaning"].get("on") and not self.cfg["meaning"].get("url"):
            need.append("embed:" + (self.cfg["meaning"].get("model") or "all-MiniLM-L6-v2"))
        if need:
            self.local.start(int(loc.get("port", 8790)), need)
        if self.cfg["llm"].get("on"):
            self.local.start_ollama(self.cfg["llm"].get("url", ""))

    def local_url(self):
        return self.local.url() if self.local.poll_ready() else ""

    def _start_engine(self, ecfg):
        if ecfg["id"] in self.engines:            # already started (e.g. as another one's fallback): never twice
            return
        e = engines.make(ecfg)
        ok, why = e.check()
        if not ok:
            e.state, e.why = "missing", why
            self.engines[e.id] = e
            fb = ecfg.get("fallback")
            if fb and fb not in self.engines:
                self._start_engine(next((x for x in self.cfg["engines"] if x["id"] == fb), dict(id=fb, kind="typed")))
            return
        try:
            e.start(self)
        except Exception as x:
            e.state, e.why = "down", f"{type(x).__name__}: {x}"[:200]
        self.engines[e.id] = e
        self.heard_by[e.id] = tracker.Heard()

    def stop(self):
        if not self.running:
            return
        self.running = False
        if self.source:
            self.source.stop()
            self.source = None
        for e in list(self.engines.values()) + list(self.deciders.values()):
            try:
                e.stop()
            except Exception:
                pass
        self.local.stop()                 # the models are unloaded: nothing heavy keeps running
        self._save_session()
        self.publish(force=True)

    def _save_session(self):
        if not (self.session and self.session["cues"] and self.folder):
            return
        d = os.path.join(self.folder, "script", "sessions")
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, self.session["started"].replace(":", ".") + ".json"), "w", encoding="utf-8") as f:
            json.dump(self.session, f, indent=1)

    def _audio(self, x, t):
        for e in list(self.engines.values()):
            if e.running and engines.KINDS[e.kind]["audio"]:
                e.feed(x, t)

    # ---------- what the recognizers call
    def heard_text(self, eid, text, final=False):
        e = self.engines.get(eid)
        if not e or e.kind != "typed":
            raise ValueError("typing is only for the typed recognizer")
        e.say(text, final)

    def heard(self, e, text, final=False, window=False):
        """a recognizer heard something: keep it with that recognizer's recent words and wake the loop"""
        h = self.heard_by.get(e.id)
        if h is None:
            h = self.heard_by[e.id] = tracker.Heard()
        with self.lock:
            h.update(text, final=final, window=window, t=time.monotonic())
        self.wake.set()

    def scored(self, e, scores):
        with self.lock:
            self.extra[e.id] = (time.monotonic(), scores)
        self.wake.set()

    def hints(self):
        s, pos = self.script, max(0, self.tracker.pos)
        li = s.words[pos]["line"] if s.words else 0
        nxt = [l for l in s.lines[li:] if l["kind"] in ("line", "sung")][: self.cfg["tracking"]["hint_lines"]]
        lo, hi = max(0, pos - 30), min(len(s.words), pos + 300)
        words = sorted({w["w"] for w in s.words[lo:hi]})
        rare = []
        for l in nxt:
            for w in s.words[l["w0"]:l["w1"]]:
                if w["weight"] >= 1.2 and w["w"] not in rare:
                    rare.append(w["w"])
        names = sorted({l["who"] for l in nxt if l["who"]})
        frags = [" ".join(x["w"] for x in s.words[l["w0"]:l["w1"]][:6]) for l in nxt]
        return dict(text=" ".join(l["text"] for l in nxt), words=words, phrases=names + rare + frags)

    def window(self, narrow=False):
        p = self.tracker.pos
        return (p - 10, p + 80) if narrow else self.tracker.window()

    # ---------- the loop: combine, move, check the cues
    def _loop(self):
        while self.running:
            self.wake.wait(0.5)
            self.wake.clear()
            if not self.running:
                break
            try:
                self.update()
            except Exception as e:
                self.problems = (self.problems + [f"{type(e).__name__}: {e}"])[-5:]
            self._fallbacks()

    def _fallbacks(self):
        for e in list(self.engines.values()):
            fb = e.cfg.get("fallback")
            if e.state in ("down", "missing") and fb and fb not in self.engines:
                c = next((x for x in self.cfg["engines"] if x["id"] == fb), None)
                if c:
                    self._start_engine(c)

    def active(self, eid):
        """an engine, or the fallback standing in for it"""
        seen = set()
        while eid and eid not in seen:
            seen.add(eid)
            e = self.engines.get(eid)
            if e and e.state == "running":
                return e
            eid = (e.cfg.get("fallback") if e else "") or ""
        return None

    def update(self):
        with self.lock:
            lo, hi = self.window()
            m = self.tracker.m
            per = {}
            for eid, h in self.heard_by.items():
                if h.seq != getattr(h, "used", -1) or eid not in self.guesses:
                    per[eid] = m.scores(h.recent(), lo, hi)
                    h.used = h.seq
                    h.scores = per[eid]
                else:
                    per[eid] = getattr(h, "scores", {})
            typed = self.engines.get("typed")
            th = self.heard_by.get("typed")
            fresh_typed = typed and th and th.seq > 0 and time.monotonic() - th.t < 5
            now = time.monotonic()
            slots = self.wanted()
            fused, prov = {}, None
            c = self.cfg["combine"]

            def get(eid):
                e = self.active(eid)
                return per.get(e.id, {}) if e else {}

            if fresh_typed:                                    # typing / replay overrides (testing)
                fused = per.get("typed", {})
            elif c in ("single", "compare"):
                fused = get(slots["main"][0]) if slots.get("main") else {}
            elif c == "fast_confirm":
                fast, conf = slots["fast"][0], slots["confirm"][0]
                ce = self.active(conf)
                fs = get(fast)
                ch = self.heard_by.get(ce.id) if ce else None
                conf_fresh = ch and ch.seq > 0 and now - ch.t < 3.5
                if fs:
                    pj = max(fs, key=lambda j: fs[j] - tracker.jump_cost(j - self.tracker.pos))
                    prov = pj if fs[pj] >= self.tracker.MIN and 0 <= pj - self.tracker.pos <= 40 else None
                fused = get(conf) if conf_fresh else {j: v * 0.85 for j, v in fs.items()}
            elif c == "speech_singing":
                sp, sg = get(slots["speech"][0]), get(slots["singing"][0])
                words = self.script.words
                for j in set(sp) | set(sg):
                    fused[j] = (sg if words[j].get("sung") else sp).get(j, 0.0)
            elif c == "vote":
                ids = slots["vote"]
                n = 0
                for eid in ids:
                    sc = get(eid)
                    if not sc:
                        continue
                    n += 1
                    for j in sc:                               # a word or two apart still counts as the same place
                        v = max(sc[j], 0.9 * max(sc.get(k, 0.0) for k in range(j - 2, j + 3)))
                        fused[j] = fused.get(j, 0.0) + v
                if n:
                    fused = {j: v / max(1, n) * (1 + 0.15 * (n - 1)) for j, v in fused.items()}
            for k, (t, sc) in list(self.extra.items()):         # script check, deciders
                if now - t > 2.0:
                    continue
                w = self.cfg["align"]["weight"] if k in self.engines else 1.0
                for j, v in sc.items():
                    if lo <= j < hi:
                        fused[j] = fused.get(j, 0.0) + w * v
            # every recognizer's own guess (for compare / vote display and agreement)
            self.guesses = {}
            for eid, sc in per.items():
                if sc:
                    j = max(sc, key=sc.get)
                    self.guesses[eid] = dict(word=j, score=round(sc[j], 2))
            moved = self.tracker.step(fused) if fused else False
            self.provisional = prov if prov is not None and prov > self.tracker.pos else None
            if self.tracker.state in ("holding", "lost"):
                self._ask_deciders()
            self._check_anchors()
        self.publish(force=moved)

    def _ask_deciders(self):
        if not self.deciders:
            return
        h = max(self.heard_by.values(), key=lambda x: x.t, default=None)
        if not h or time.monotonic() - h.t > 3:
            return
        s, pos = self.script, max(0, self.tracker.pos)
        li = s.words[pos]["line"]
        lines = [(k, l["text"], l["w1"] - 1) for k, l in enumerate(s.lines) if l["kind"] in ("line", "sung") and l["w1"] > l["w0"]
                 and li - 3 <= k <= li + 25]
        for d in self.deciders.values():
            if d.state in ("running", "down"):
                d.ask(h.recent(), lines)

    # ---------- cues
    def _check_anchors(self):
        pos, t = self.tracker.pos, time.monotonic()
        for a in self.anchors:
            key = f"{a['kind']} {a['num']}"
            if a["word"] <= pos and key not in self.passed:
                self.passed.add(key)
                # skipped past it (more than a line beyond): say so rather than calling it on time
                skipped = pos - a["word"] > 25
                self.due[key] = dict(at=t, wall=time.time(), skipped=skipped)
                self.push(dict(type="follow_due", kind=a["kind"], num=a["num"], label=a.get("label", ""), skipped=skipped,
                               conf=self.tracker.conf))
                self.session["cues"].append(dict(cue=key, due=time.strftime("%H:%M:%S"), skipped=skipped, conf=self.tracker.conf))

    def operator_go(self, kind, num):
        """the operator took a cue (moved Show mode): how late or early, against when the follower said it was due"""
        key = f"{kind} {num}"
        d = self.due.get(key)
        if d:
            late = round(time.monotonic() - d["at"], 1)
            res = dict(cue=key, late=late, verdict="late" if late > self.cfg["verify"]["late_after"] else "on time")
        else:
            a = next((a for a in self.anchors if f"{a['kind']} {a['num']}" == key), None)
            left = a["word"] - self.tracker.pos if a else None
            res = dict(cue=key, early_words=left, verdict="early" if left and left > 0 else "no place in the script")
        if self.session is not None:
            self.session["cues"].append(dict(res, taken=time.strftime("%H:%M:%S")))
        self.push(dict(type="follow_taken", **res))
        return res

    def set_pos(self, word):
        with self.lock:
            self.tracker.set(int(word))
            # cues after the new place can come again; cues before it count as passed
            for a in self.anchors:
                key = f"{a['kind']} {a['num']}"
                if a["word"] > self.tracker.pos:
                    self.passed.discard(key)
                else:
                    self.passed.add(key)
        self.publish(force=True)

    def anchor_set(self, kind, num, word, label=""):
        try:
            with open(anchors_file(self.folder), encoding="utf-8") as f:
                m = json.load(f)
        except (OSError, ValueError):
            m = {}
        key = f"{kind} {num}"
        if word is None or word < 0:
            m.pop(key, None)
        else:
            ctxw = [w["w"] for w in self.script.words[max(0, word - 5):word + 1]]
            m[key] = dict(word=word, context=ctxw, label=label)
        os.makedirs(os.path.dirname(anchors_file(self.folder)), exist_ok=True)
        with open(anchors_file(self.folder), "w", encoding="utf-8") as f:
            json.dump(m, f, indent=1)
        self.anchors = place_anchors(self.folder, self.script, self.scenes)
        self.publish(force=True)

    # ---------- what the page sees
    def state(self):
        if not self.script:
            return dict(running=False, mode=self.cfg["mode"])
        t = self.tracker
        nxt = next((a for a in self.anchors if a["word"] > t.pos and f"{a['kind']} {a['num']}" not in self.passed), None)
        engs = []
        for e in list(self.engines.values()) + list(self.deciders.values()):
            st = e.status()
            g = self.guesses.get(e.id)
            if g:
                st.update(g, agree=abs(g["word"] - t.pos) <= 6)
            engs.append(st)
        agree = sum(1 for g in self.guesses.values() if abs(g["word"] - t.pos) <= 6)
        return dict(running=self.running, word=t.pos, line=self.script.words[t.pos]["line"] if t.pos >= 0 else -1,
                    conf=t.conf, status=t.state, why=t.why, provisional=self.provisional, agree=agree, voters=len(self.guesses),
                    next=dict(nxt, words_left=nxt["word"] - t.pos) if nxt else None, mode=self.cfg["mode"], combine=self.cfg["combine"],
                    engines=engs, level=round(self.source.level, 4) if self.source else None,
                    audio_error=self.source.error if self.source else "", problems=self.problems, local=self.local.status())

    def publish(self, force=False):
        now = time.monotonic()
        if not force and now - self.last_push < 0.12:
            return
        self.last_push = now
        self.push(dict(type="follow", state=self.state()))

