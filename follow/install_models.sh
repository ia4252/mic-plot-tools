#!/bin/bash
# Script follow: install the optional recognizers and models on this Mac (several GB, once).
# They go in follow/.venv (their own Python, so the app itself stays plain Python 3) and the usual model caches.
# Remove everything again: rm -rf follow/.venv follow/models ~/.cache/huggingface ; ollama rm qwen2.5:3b
set -e
cd "$(dirname "$0")"
command -v uv >/dev/null || { echo "needs uv: brew install uv"; exit 1; }
echo "== Python environment for the models (follow/.venv)"
uv venv --python 3.12 .venv
echo "== packages"
uv pip install --python .venv/bin/python mlx-whisper parakeet-mlx torch transformers sentence-transformers numpy
echo "== models (downloaded once into ~/.cache/huggingface)"
.venv/bin/python - <<'PY'
from huggingface_hub import snapshot_download
for repo in ["mlx-community/whisper-large-v3-turbo", "mlx-community/parakeet-tdt-0.6b-v2",
             "facebook/wav2vec2-base-960h", "sentence-transformers/all-MiniLM-L6-v2"]:
    print("  ", repo, flush=True)
    snapshot_download(repo)
PY
echo "== Vosk (runs inside the app)"
/usr/bin/python3 -m pip install --user --quiet vosk
mkdir -p models
if [ ! -d models/vosk-model-en-us-0.22-lgraph ]; then
  if curl -fL -o models/vosk.zip https://alphacephei.com/vosk/models/vosk-model-en-us-0.22-lgraph.zip; then
    (cd models && unzip -q vosk.zip && rm vosk.zip)
  else
    echo "   couldn't download the Vosk model (the rest goes on); run this script again later"; rm -f models/vosk.zip
  fi
fi
echo "== Ollama + a small decider model (qwen2.5:3b)"
command -v ollama >/dev/null || brew install ollama
if ! curl -s http://127.0.0.1:11434/api/tags >/dev/null; then (ollama serve >/dev/null 2>&1 &) ; sleep 3; STARTED=1; fi
ollama pull qwen2.5:3b
ollama pull nomic-embed-text
[ -n "$STARTED" ] && pkill -f "ollama serve" || true
echo "== done"
