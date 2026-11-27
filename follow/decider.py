"""Deciders: help when the actor's words don't match the script's but the meaning does.

  meaning  - a small embedding model compares what was just said with the lines near here by meaning
             ("I didn't miss the train, I let it leave" ~ "I didn't miss it. I let it go."). Tiny and fast
             (~10–30 ms a time). In the local model server, or any OpenAI-style /embeddings server
             (Ollama on this Mac, or the workstation).
  llm      - a small language model is asked "which of these lines was that?" only when the follower is unsure
             (holding / lost), at most every few seconds, never in the way: its answer is just more evidence,
             and the follower still has to agree. Any OpenAI-style /chat/completions server: Ollama / LM Studio
             on this Mac (e.g. qwen2.5:3b), or a bigger model on the workstation.
Both report like a recognizer: ctx.scored(self, {word index: score}).
"""
import json, threading, time, urllib.request

import numpy as np


def post_json(url, body, key="", timeout=5):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + key} if key else {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


class Base:
    kind = ""

    def __init__(self, cfg):
        self.cfg, self.id = cfg, self.kind
        self.state, self.why, self.latency, self.last, self.busy, self.at = "off", "", None, "", False, 0.0

    def status(self):
        return dict(id=self.id, kind=self.kind, state=self.state, why=self.why, latency=self.latency, last=self.last[-80:])

    def start(self, ctx):
        self.ctx, self.state = ctx, "running"

    def stop(self):
        self.state = "off"

    def ask(self, heard, lines):
        """heard: recent words; lines: [(line index, text, last word index)]. Runs in the background."""
        if self.busy or time.monotonic() - self.at < float(self.cfg.get("every", 2.0)) or not heard or not lines:
            return
        self.busy, self.at = True, time.monotonic()
        threading.Thread(target=self._run, args=(heard, lines), daemon=True).start()

    def _run(self, heard, lines):
        t0 = time.monotonic()
        try:
            sc = self.decide(heard, lines)
            self.latency = round(time.monotonic() - t0, 2)
            if sc:
                self.ctx.scored(self, sc)
            if self.state == "down":
                self.state = "running"
        except Exception as e:                   # tried again next time it's asked (e.g. the model server was still loading)
            self.state, self.why = "down", f"{type(e).__name__}: {e}"[:200]
        finally:
            self.busy = False


class Meaning(Base):
    kind = "meaning"

    def __init__(self, cfg):
        super().__init__(cfg)
        self.cache, self.model = {}, None

    def embed(self, texts):
        """from the url given (Ollama, a workstation), or else the local model server"""
        url = (self.cfg.get("url") or "").rstrip("/") or ((self.ctx.local_url() or "") + "/v1" if self.ctx.local_url() else "")
        if not url:
            raise RuntimeError("the local model server isn't running yet")
        r = post_json(url + "/embeddings", dict(model=self.cfg.get("model") or "all-MiniLM-L6-v2", input=texts),
                      self.cfg.get("key", ""), timeout=float(self.cfg.get("timeout") or 3))
        v = np.array([d["embedding"] for d in r["data"]], np.float32)
        return v / (np.linalg.norm(v, axis=1, keepdims=True) + 1e-9)

    def decide(self, heard, lines):
        todo = [t for _, t, _ in lines if t not in self.cache]
        if todo:
            for t, e in zip(todo, self.embed(todo)):
                self.cache[t] = e
        q = self.embed([" ".join(heard)])[0]
        out, best = {}, (0, "")
        for li, t, end in lines:
            s = float(self.cache[t] @ q)
            if s > best[0]:
                best = (s, t)
            if s > float(self.cfg.get("min", 0.6)):
                out[end] = round((s - 0.5) * 7, 2)          # 0.6 -> 0.7, 0.9 -> 2.8
        self.last = f"{best[0]:.2f} {best[1][:50]}"
        return out


class LLM(Base):
    kind = "llm"

    def decide(self, heard, lines):
        listing = "\n".join(f"{k + 1}. {t}" for k, (_, t, _) in enumerate(lines))
        prompt = ("A live theatre performance. These are script lines near where the actors are, in order:\n" + listing +
                  f"\n\nThe speech recognizer just heard (may have errors, the actor may paraphrase or skip): \"{' '.join(heard)}\"\n"
                  "Which line number were they saying? Answer with just the number, or 0 if it isn't any of them.")
        r = post_json(self.cfg.get("url", "http://127.0.0.1:11434/v1").rstrip("/") + "/chat/completions",
                      dict(model=self.cfg.get("model") or "qwen2.5:3b", temperature=0, max_tokens=4,
                           messages=[{"role": "user", "content": prompt}]), self.cfg.get("key", ""), timeout=float(self.cfg.get("timeout") or 4))
        ans = r["choices"][0]["message"]["content"].strip()
        self.last = ans
        digits = "".join(ch for ch in ans if ch.isdigit())
        k = int(digits) - 1 if digits else -1
        if 0 <= k < len(lines):
            return {lines[k][2]: float(self.cfg.get("weight", 2.5))}
        return {}


CLASSES = dict(meaning=Meaning, llm=LLM)
