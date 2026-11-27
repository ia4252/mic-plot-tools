"""The recognizers. Each turns audio into heard words (or, for "align", straight into scores for script places).

Every one is optional: its packages are imported only when it's started, and a missing one says how to get it.
They all run the same way: start(ctx) / feed(audio) / stop(), and report through ctx:
    ctx.heard(engine, text, final=False, window=False)   words heard
    ctx.scored(engine, {word index: score})              (align) how well places in the script fit the audio
    ctx.hints() -> {"text": the next lines, "words": the words near here, "phrases": names / rare words}
    ctx.window() -> (lo, hi) the script words worth checking now

Script-specific help (scenario 1) is "hints": each recognizer that can be steered is given what's coming up
(Whisper: as its prompt; Apple: as contextual phrases; Vosk: as the only words it may hear; remote servers: as
the prompt). Scenario 2 is the "align" engine. Scenario 3 (your own fine-tuned model) needs no new code here:
point Whisper / Parakeet / align at the fine-tuned model's folder or name (see docs/FOLLOW.md).
"""
import io, json, os, queue, subprocess, tempfile, threading, time, urllib.request, uuid, wave

import numpy as np

from . import audio as au
from . import ctc

HERE = os.path.dirname(os.path.abspath(__file__))
KINDS = {
    "typed":    dict(name="Typed / simulated", audio=False, streams=True, hints=False,
                     about="No audio: type what's said (or replay a transcript). For trying it out and rehearsing the follower."),
    "apple":    dict(name="Apple on-device speech", audio=True, streams=True, hints=True,
                     about="Built into macOS, streams with ~0.3–0.6 s delay, free, nothing to install. Weak on singing."),
    "whisper":  dict(name="Whisper (on this Mac)", audio=True, streams=False, hints=True,
                     about="Most accurate, best on singing; ~1 s behind. Runs in the local model server (follow/install_models.sh)."),
    "parakeet": dict(name="NVIDIA Parakeet (on this Mac)", audio=True, streams=False, hints=False,
                     about="Very accurate on speech, fast (~0.5 s). Runs in the local model server. Can't take hints."),
    "vosk":     dict(name="Vosk (script words only)", audio=True, streams=True, hints=True,
                     about="Light and fast (~0.2 s); hears only words from the script near here. pip3 install vosk + a model folder."),
    "remote":   dict(name="Server on a workstation", audio=True, streams=False, hints=True,
                     about="Any OpenAI-style /audio/transcriptions server (e.g. follow/worker.py or speaches on a GPU workstation)."),
    "align":    dict(name="Script check (align)", audio=True, streams=True, hints=False,
                     about="Scenario 2: scores 'does the audio sound like the next words?' with wav2vec2. Best help in songs. "
                           "Runs in the local model server, or on a workstation (follow/worker.py)."),
    "band":     dict(name="Band follower (planned)", audio=True, streams=True, hints=False,
                     about="Planned: follows the band against a rehearsal recording of each number (chroma + online DTW)."),
}


def wav_bytes(x):
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(au.RATE)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
    return b.getvalue()


def post_multipart(url, fields, files, timeout=10, headers=None):
    bound = uuid.uuid4().hex
    body = io.BytesIO()
    for k, v in fields.items():
        body.write(f"--{bound}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode())
    for k, (name, data, ctype) in files.items():
        body.write(f"--{bound}\r\nContent-Disposition: form-data; name=\"{k}\"; filename=\"{name}\"\r\nContent-Type: {ctype}\r\n\r\n".encode())
        body.write(data)
        body.write(b"\r\n")
    body.write(f"--{bound}--\r\n".encode())
    req = urllib.request.Request(url, data=body.getvalue(), method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={bound}", **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b"{}")


class Engine:
    def __init__(self, cfg):
        self.cfg = cfg
        self.id, self.kind = cfg["id"], cfg["kind"]
        self.state, self.why, self.latency, self.last = "off", "", None, ""
        self.ctx, self.running, self.fails = None, False, 0

    def status(self):
        return dict(id=self.id, kind=self.kind, state=self.state, why=self.why, latency=self.latency, last=self.last[-80:])

    def check(self):
        """(can it run, why not)"""
        return True, ""

    def start(self, ctx):
        self.ctx, self.running, self.state, self.why = ctx, True, "running", ""

    def feed(self, x, t):
        pass

    def stop(self):
        self.running = False
        self.state = "off"

    def failed(self, e):
        self.fails += 1
        self.why = f"{type(e).__name__}: {e}"[:200]
        if self.fails >= 3:
            self.state = "down"           # core.py switches to this engine's fallback, if it has one


class Typed(Engine):
    """text comes from the page (type it, or replay a transcript)"""

    def say(self, text, final=True):
        self.last = text
        self.ctx.heard(self, text, final=final)


class Chunked(Engine):
    """recognizers that work on a chunk of audio at a time: every `every` s, transcribe the last `seconds` s.
    The follower only needs the latest words, so each result simply replaces the last (window=True)."""
    every, seconds = 1.0, 6.0

    def start(self, ctx):
        super().start(ctx)
        self.ring = au.Ring(max(self.seconds, 8))
        self.load()
        threading.Thread(target=self._loop, daemon=True).start()

    def load(self):
        pass

    def feed(self, x, t):
        self.ring.add(x)

    def _loop(self):
        every = float(self.cfg.get("every") or self.every)
        secs = float(self.cfg.get("seconds") or self.seconds)
        while self.running:
            t0 = time.monotonic()
            x = self.ring.last(secs)
            if len(x) > au.RATE * 0.8 and float(np.sqrt(np.mean(x * x))) > float(self.cfg.get("gate", 0.004)):
                try:
                    hints = self.ctx.hints() if self.cfg.get("hints", True) and KINDS[self.kind]["hints"] else {}
                    text = self.transcribe(x, hints.get("text", ""))
                    self.latency = round(time.monotonic() - t0, 2)
                    self.fails = 0
                    self.state, self.why = "running", ""
                    self.last = text
                    self.ctx.heard(self, text, window=True)
                except Exception as e:
                    if self.state != "starting":
                        self.failed(e)
            time.sleep(max(0.05, every - (time.monotonic() - t0)))

    def transcribe(self, x, prompt):
        raise NotImplementedError


VENV_PY = os.path.join(HERE, ".venv", "bin", "python")


def local_ready():
    return os.path.exists(VENV_PY)


class Local(Chunked):
    """models on this Mac: run by the local model server (follow/worker.py in follow/.venv), which the app
    starts only while following needs it"""
    default = ""

    def check(self):
        if not local_ready():
            return False, "not installed yet: run follow/install_models.sh"
        if not self.ctx_local_on():
            return False, "the local model server is switched off (Script follow › Local model server)"
        return True, ""

    def ctx_local_on(self):
        from . import core
        return core.load_config().get("local", {}).get("on", True)

    def transcribe(self, x, prompt):
        url = self.ctx.local_url()
        if not url:
            self.state, self.why = "starting", "the local model server is starting (loading models)"
            raise RuntimeError(self.why)
        r = post_multipart(url + "/v1/audio/transcriptions",
                           dict(model=self.cfg.get("model") or self.default, prompt=prompt[-600:] if self.cfg.get("hints", True) else ""),
                           dict(file=("chunk.wav", wav_bytes(x), "audio/wav")), timeout=float(self.cfg.get("timeout") or 6))
        if r.get("error"):
            raise RuntimeError(r["error"])
        return r.get("text", "")


class Whisper(Local):
    default = "mlx-community/whisper-large-v3-turbo"


class Parakeet(Local):
    every = 0.6
    default = "mlx-community/parakeet-tdt-0.6b-v2"


class Remote(Chunked):
    """a transcription server on another computer (OpenAI-style /v1/audio/transcriptions)"""

    def check(self):
        return (True, "") if self.cfg.get("url") else (False, "set the server's address")

    def transcribe(self, x, prompt):
        url = self.cfg["url"].rstrip("/") + "/audio/transcriptions"
        key = self.cfg.get("key") or ""
        r = post_multipart(url, dict(model=self.cfg.get("model") or "whisper-1", prompt=prompt[-600:], language="en",
                                     response_format="json", temperature="0"),
                           dict(file=("chunk.wav", wav_bytes(x), "audio/wav")), timeout=float(self.cfg.get("timeout") or 4),
                           headers={"Authorization": "Bearer " + key} if key else None)
        return r.get("text", "")


class Vosk(Engine):
    def check(self):
        try:
            __import__("vosk")
        except ImportError:
            return False, "needs: pip3 install vosk, and a model folder (alphacephei.com/vosk/models)"
        return (True, "") if os.path.isdir(self.folder()) else (False, "set the Vosk model folder (follow/install_models.sh downloads one)")

    def folder(self):
        m = self.cfg.get("model") or ""
        return m if os.path.isabs(m) else os.path.join(os.path.dirname(HERE), m)

    def start(self, ctx):
        super().start(ctx)
        from vosk import KaldiRecognizer, Model, SetLogLevel
        SetLogLevel(-1)
        self.KR, self.model = KaldiRecognizer, Model(self.folder())
        self.rec, self.vocab = None, None
        self._fresh()

    def _fresh(self):
        words = sorted(set(self.ctx.hints().get("words", []))) if self.cfg.get("hints", True) else []
        if words and words != self.vocab:          # only these words (and "something else") can be heard
            self.rec = self.KR(self.model, au.RATE, json.dumps(words + ["[unk]"]))
        elif self.rec is None:
            self.rec = self.KR(self.model, au.RATE)
        self.vocab = words

    def feed(self, x, t):
        if not self.running:
            return
        t0 = time.monotonic()
        try:
            if self.rec.AcceptWaveform((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()):
                text = json.loads(self.rec.Result()).get("text", "").replace("[unk]", "")
                self.last = text
                self.ctx.heard(self, text, final=True)
                self._fresh()                       # new words near the new place
            else:
                p = json.loads(self.rec.PartialResult()).get("partial", "").replace("[unk]", "")
                if p:
                    self.ctx.heard(self, p)
            self.latency = round(time.monotonic() - t0, 3)
        except Exception as e:
            self.failed(e)


class Apple(Engine):
    """macOS speech recognition, on this Mac only, through a small helper (follow/apple_speech.swift, built the
    first time it's used). Audio goes in on stdin; heard text comes back as JSON lines."""
    SRC = os.path.join(HERE, "apple_speech.swift")
    BIN = os.path.join(HERE, "bin", "apple_speech")

    def check(self):
        if os.path.exists(self.BIN) and os.path.getmtime(self.BIN) >= os.path.getmtime(self.SRC):
            return True, ""
        return (True, "") if subprocess.run(["which", "swiftc"], capture_output=True).returncode == 0 else \
            (False, "needs the Xcode command line tools (xcode-select --install)")

    def build(self):
        if os.path.exists(self.BIN) and os.path.getmtime(self.BIN) >= os.path.getmtime(self.SRC):
            return
        os.makedirs(os.path.dirname(self.BIN), exist_ok=True)
        plist = os.path.join(HERE, "apple_speech.plist")
        r = subprocess.run(["swiftc", "-O", self.SRC, "-o", self.BIN, "-Xlinker", "-sectcreate", "-Xlinker", "__TEXT",
                            "-Xlinker", "__info_plist", "-Xlinker", plist], capture_output=True, text=True, timeout=300)
        if r.returncode:
            raise RuntimeError("couldn't build the speech helper: " + (r.stderr or r.stdout)[-400:])

    def start(self, ctx):
        super().start(ctx)
        self.build()
        self.p = subprocess.Popen([self.BIN, "--on-device" if self.cfg.get("on_device", True) else "--any"],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.q = queue.Queue(maxsize=200)
        self.sent_hints = 0
        threading.Thread(target=self._read, daemon=True).start()
        threading.Thread(target=self._write, daemon=True).start()

    def _frame(self, kind, data):
        self.p.stdin.write(kind + len(data).to_bytes(4, "little") + data)

    def _write(self):
        try:
            while self.running and self.p.poll() is None:
                if self.cfg.get("hints", True) and time.monotonic() - self.sent_hints > 3:
                    self._frame(b"H", json.dumps(self.ctx.hints().get("phrases", [])[:100]).encode())
                    self.sent_hints = time.monotonic()
                try:
                    x = self.q.get(timeout=0.5)
                except queue.Empty:
                    continue
                self._frame(b"A", (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
                self.p.stdin.flush()
        except (BrokenPipeError, OSError) as e:
            self.failed(e)

    def _read(self):
        for line in self.p.stdout:
            try:
                m = json.loads(line)
            except ValueError:
                continue
            if m.get("error"):
                self.why = m["error"]
                if m.get("fatal"):
                    self.state = "down"
                continue
            self.last = m.get("text", "")
            self.ctx.heard(self, self.last, final=bool(m.get("final")))
        if self.running:
            err = self.p.stderr.read().decode(errors="replace").strip()
            self.state, self.why = "down", (self.why or err[-300:] or "the speech helper stopped")

    def feed(self, x, t):
        if self.running:
            try:
                self.q.put_nowait(x)
            except queue.Full:
                pass

    def stop(self):
        super().stop()
        try:
            self.p.stdin.close()
            self.p.terminate()
        except Exception:
            pass


class Align(Engine):
    """scenario 2: wav2vec2 letter probabilities for the last few seconds, scored against the next few lines.
    The model runs in the local model server (or a workstation's, if a server address is set)."""
    every, seconds = 0.5, 4.0

    def check(self):
        if self.cfg.get("url"):
            return True, ""
        if not local_ready():
            return False, "not installed yet: run follow/install_models.sh   (or use a workstation's server)"
        return Local.ctx_local_on(self) and (True, "") or (False, "the local model server is switched off")

    def start(self, ctx):
        super().start(ctx)
        self.ring = au.Ring(8)
        threading.Thread(target=self._loop, daemon=True).start()

    def feed(self, x, t):
        self.ring.add(x)

    def emissions(self, x):
        url = (self.cfg.get("url") or "").rstrip("/") or self.ctx.local_url()
        if not url:
            self.state, self.why = "starting", "the local model server is starting (loading models)"
            raise RuntimeError(self.why)
        r = post_multipart(url + "/emissions", dict(model=self.cfg.get("model") or ""),
                           dict(file=("chunk.wav", wav_bytes(x), "audio/wav")), timeout=float(self.cfg.get("timeout") or 3))
        if r.get("error"):
            raise RuntimeError(r["error"])
        self.vocab, self.blank = r["vocab"], r.get("blank", 0)
        return np.array(r["logprobs"], np.float32)

    def _loop(self):
        while self.running:
            t0 = time.monotonic()
            x = self.ring.last(float(self.cfg.get("seconds") or self.seconds))
            if len(x) > au.RATE and float(np.sqrt(np.mean(x * x))) > float(self.cfg.get("gate", 0.004)):
                try:
                    lp = self.emissions(x)
                    lo, hi = self.ctx.window(narrow=True)
                    self.ctx.scored(self, ctc.score_window(lp, self.vocab, self.ctx.script, lo, hi,
                                                           span=int(self.cfg.get("span") or 6), blank=self.blank))
                    self.latency, self.fails = round(time.monotonic() - t0, 2), 0
                    self.state, self.why = "running", ""
                except Exception as e:
                    if self.state != "starting":
                        self.failed(e)
            time.sleep(max(0.05, float(self.cfg.get("every") or self.every) - (time.monotonic() - t0)))


class Band(Engine):
    def check(self):
        return False, "planned, not built yet (see docs/FOLLOW.md: Band follower)"


CLASSES = dict(typed=Typed, apple=Apple, whisper=Whisper, parakeet=Parakeet, vosk=Vosk, remote=Remote, align=Align, band=Band)


def make(cfg):
    return CLASSES[cfg["kind"]](cfg)
