"""Audio in: 16 kHz mono float32 blocks, from an input (any channel of an interface) or from a recording.

Uses ffmpeg (no Python packages): on a Mac it reads the input through AVFoundation, picks one channel of a
multichannel interface, and can play a recording back in real time (to rehearse the follower without a cast).
Each source can also save what it hears to a .wav file (for testing later, and for training: scenario 3).
"""
import os, re, shutil, subprocess, threading, time, wave

import numpy as np

RATE = 16000
BLOCK = 1600          # 0.1 s


def ffmpeg():
    return shutil.which("ffmpeg") or next((p for p in ("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg") if os.path.exists(p)), None)


def devices():
    """the audio inputs ffmpeg can see: [{id, name}]"""
    f = ffmpeg()
    if not f:
        return []
    r = subprocess.run([f, "-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""],
                       capture_output=True, text=True, timeout=10)
    out, audio = [], False
    for line in r.stderr.splitlines():
        if "audio devices" in line:
            audio = True
            continue
        if "video devices" in line:
            audio = False
        m = re.search(r"\[(\d+)\] (.+)$", line)
        if audio and m:
            out.append(dict(id=m.group(1), name=m.group(2).strip()))
    return out


class Source:
    """runs ffmpeg and hands each 0.1 s block to every listener: fn(block float32, t seconds)"""

    def __init__(self, kind="input", device="0", channel=0, file="", record=""):
        self.kind, self.device, self.channel, self.file, self.record = kind, str(device), int(channel or 0), file, record
        self.listeners, self.proc, self.thread, self.running = [], None, None, False
        self.level, self.t, self.error = 0.0, 0.0, ""

    def cmd(self):
        f = ffmpeg()
        if not f:
            raise RuntimeError("ffmpeg isn't installed (brew install ffmpeg)")
        pick = ["-af", f"pan=mono|c0=c{self.channel}"] if self.channel else ["-ac", "1"]
        if self.kind == "file":
            src = ["-re", "-i", self.file]                # -re: play at real speed, like a live show
        else:
            src = ["-f", "avfoundation", "-i", f":{self.device}"]
        return [f, "-hide_banner", "-loglevel", "error", *src, *pick, "-ar", str(RATE), "-f", "s16le", "-"]

    def start(self):
        if self.running:
            return
        self.proc = subprocess.Popen(self.cmd(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL)
        self.running, self.t, self.error = True, 0.0, ""
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def _run(self):
        proc, rec = self.proc, None
        if self.record:
            os.makedirs(os.path.dirname(self.record), exist_ok=True)
            rec = wave.open(self.record, "wb")
            rec.setnchannels(1), rec.setsampwidth(2), rec.setframerate(RATE)
        try:
            while self.running:
                raw = proc.stdout.read(BLOCK * 2)
                if not raw:
                    if self.kind == "file":           # end of a recording: a little silence so the last words finish
                        for _ in range(20):
                            for fn in list(self.listeners):
                                fn(np.zeros(BLOCK, np.float32), self.t)
                            time.sleep(BLOCK / RATE)
                    break
                if rec:
                    rec.writeframes(raw)
                x = np.frombuffer(raw, "<i2").astype(np.float32) / 32768.0
                self.t += len(x) / RATE
                self.level = float(np.sqrt(np.mean(x * x))) if len(x) else 0.0
                for fn in list(self.listeners):
                    try:
                        fn(x, self.t)
                    except Exception as e:           # one bad listener mustn't stop the audio
                        self.error = f"{type(e).__name__}: {e}"
        finally:
            if rec:
                rec.close()
            err = proc.stderr.read().decode(errors="replace").strip() if proc and proc.stderr else ""
            if proc is self.proc:                # not if it was already restarted
                if err and self.running:
                    self.error = err.splitlines()[-1]
                self.running = False

    def stop(self):
        self.running = False
        if self.proc:
            self.proc.terminate()
            try:
                self.proc.wait(3)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.proc = None


class Ring:
    """the last few seconds of audio, for recognizers that work on chunks"""

    def __init__(self, seconds=8):
        self.buf = np.zeros(int(RATE * seconds), np.float32)
        self.n, self.lock = 0, threading.Lock()

    def add(self, x, t=0):
        with self.lock:
            k = len(x)
            self.buf = np.concatenate((self.buf[k:], x)) if k < len(self.buf) else x[-len(self.buf):].copy()
            self.n += k

    def last(self, seconds):
        with self.lock:
            k = min(int(RATE * seconds), self.n, len(self.buf))
            return self.buf[len(self.buf) - k:].copy()
