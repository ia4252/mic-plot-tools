#!/usr/bin/env python3
"""The model server for script follow. It runs the heavy models in their own process (and their own Python),
so the app stays plain Python and nothing heavy is loaded unless you're following.

On this Mac the app starts it by itself when following needs it, and stops it when you stop:
    follow/.venv/bin/python follow/worker.py --host 127.0.0.1 --port 8790 --preload ...
(follow/install_models.sh makes follow/.venv and downloads the models.)

On a workstation (e.g. one with an NVIDIA GPU), run it yourself:
    pip install faster-whisper torch transformers sentence-transformers numpy
    python3 worker.py --port 8000
and add it in the app as "Server on a workstation": http://<that machine>:8000/v1

Endpoints (OpenAI-style where there is one, so other servers can stand in):
    POST /v1/audio/transcriptions   file=<wav>, model, prompt   -> {"text"}
         model: mlx-community/whisper-...  (Mac, MLX) · ...parakeet...  (Mac, MLX) · large-v3 etc. (faster-whisper)
    POST /emissions                 file=<wav>, model           -> {"vocab", "blank", "logprobs"}   (wav2vec2, script check)
    POST /v1/embeddings             {"model", "input": [...]}   -> {"data": [{"embedding"}]}        (meaning match)
    GET  /health                                                -> {"ok", "loaded": [...]}
Only use it on your own network: there's no password unless you pass --key (and put the same key in the app).
"""
import argparse, email, io, json, os, sys, tempfile, threading, time, wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np

A = None
MODELS = {}
LOCK = threading.Lock()          # one model call at a time (MLX / MPS aren't happy with parallel calls)


def read_wav(data):
    with wave.open(io.BytesIO(data)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768.0
        if w.getnchannels() > 1:
            x = x.reshape(-1, w.getnchannels()).mean(1)
        return x, w.getframerate()


def form(handler, body):
    raw = b"Content-Type: " + handler.headers["Content-Type"].encode() + b"\r\n\r\n" + body
    msg = email.message_from_bytes(raw)
    return {p.get_param("name", header="content-disposition"): p.get_payload(decode=True) for p in msg.get_payload()}


def has(mod):
    try:
        __import__(mod)
        return True
    except ImportError:
        return False


# ------------------------------------------------------------------ the models (each loaded once, on first use)
def transcribe(x, model, prompt):
    model = model or A.whisper
    if "parakeet" in model.lower():
        if model not in MODELS:
            from parakeet_mlx import from_pretrained
            MODELS[model] = from_pretrained(model)
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
            w = wave.open(f, "wb")
            w.setnchannels(1), w.setsampwidth(2), w.setframerate(16000)
            w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
            w.close()
        try:
            return MODELS[model].transcribe(f.name).text
        finally:
            os.unlink(f.name)
    if has("mlx_whisper") and ("/" in model or not has("faster_whisper")):
        import mlx_whisper
        repo = model if "/" in model else f"mlx-community/whisper-{model}"
        MODELS.setdefault(repo, "mlx")
        r = mlx_whisper.transcribe(x, path_or_hf_repo=repo, initial_prompt=prompt or None, language="en",
                                   condition_on_previous_text=False, temperature=0.0, verbose=None)
        return r.get("text", "")
    if model not in MODELS:
        from faster_whisper import WhisperModel
        cuda = has("torch") and __import__("torch").cuda.is_available()
        MODELS[model] = WhisperModel(model, device="cuda" if cuda else "auto", compute_type="float16" if cuda else "auto")
    segs, _ = MODELS[model].transcribe(x, initial_prompt=prompt or None, language="en", beam_size=1, condition_on_previous_text=False)
    return " ".join(s.text for s in segs)


def emissions(x, model):
    model = model or A.align
    if model not in MODELS:
        import torch
        from transformers import Wav2Vec2ForCTC, Wav2Vec2Processor
        dev = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"
        p = Wav2Vec2Processor.from_pretrained(model)
        MODELS[model] = (torch, p, Wav2Vec2ForCTC.from_pretrained(model).to(dev).eval(), dev)
    torch, p, m, dev = MODELS[model]
    with torch.no_grad():
        inp = p(x, sampling_rate=16000, return_tensors="pt").input_values.to(dev)
        lp = torch.log_softmax(m(inp).logits[0], -1).float().cpu().numpy()
    return dict(vocab=p.tokenizer.get_vocab(), blank=p.tokenizer.pad_token_id or 0, logprobs=np.round(lp, 3).tolist())


def embed(texts, model):
    model = model or A.embed
    if model not in MODELS:
        from sentence_transformers import SentenceTransformer
        MODELS[model] = SentenceTransformer(model)
    v = MODELS[model].encode(texts)
    return [dict(embedding=[round(float(f), 5) for f in row], index=k) for k, row in enumerate(v)]


def preload(names):
    silence = np.zeros(16000, np.float32)
    for n in names:
        t0 = time.time()
        try:
            with LOCK:
                if n.startswith("align:"):
                    emissions(silence, n[6:])
                elif n.startswith("embed:"):
                    embed(["hello"], n[6:])
                else:
                    transcribe(silence, n, "")
            print(f"loaded {n} ({time.time() - t0:.1f} s)", flush=True)
        except Exception as e:
            print(f"couldn't load {n}: {type(e).__name__}: {e}", flush=True)
    READY[0] = True


READY = [False]


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def reply(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        self.reply(200, dict(ok=True, ready=READY[0], loaded=sorted(MODELS)))

    def do_POST(self):
        if A.key and self.headers.get("Authorization") != "Bearer " + A.key:
            return self.reply(401, dict(error="wrong key"))
        try:
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            path = self.path.rstrip("/")
            t0 = time.time()
            if path.endswith("/embeddings"):
                j = json.loads(body)
                inp = j["input"] if isinstance(j["input"], list) else [j["input"]]
                with LOCK:
                    out = dict(data=embed(inp, j.get("model")))
            else:
                f = form(self, body)
                x, sr = read_wav(f["file"])
                model = (f.get("model") or b"").decode()
                with LOCK:
                    if path.endswith("/audio/transcriptions"):
                        out = dict(text=transcribe(x, model, (f.get("prompt") or b"").decode()))
                    elif path.endswith("/emissions"):
                        out = emissions(x, model)
                    else:
                        return self.reply(404, dict(error="not found"))
            out["seconds"] = round(time.time() - t0, 3)
            self.reply(200, out)
        except Exception as e:
            self.reply(500, dict(error=f"{type(e).__name__}: {e}"))


def main():
    global A
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--whisper", default="large-v3")
    ap.add_argument("--align", default="facebook/wav2vec2-base-960h")
    ap.add_argument("--embed", default="all-MiniLM-L6-v2")
    ap.add_argument("--preload", default="", help="comma list: whisper/parakeet model names, align:<model>, embed:<model>")
    ap.add_argument("--key", default="")
    A = ap.parse_args()
    srv = ThreadingHTTPServer((A.host, A.port), H)
    print(f"script follow model server on http://{A.host}:{A.port}", flush=True)
    names = [n for n in A.preload.split(",") if n]
    if names:
        threading.Thread(target=preload, args=(names,), daemon=True).start()
    else:
        READY[0] = True
    srv.serve_forever()


if __name__ == "__main__":
    sys.exit(main())
