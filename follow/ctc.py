"""Scenario 2 ("check only the next few lines"): instead of asking a model "what was said?", ask "does this audio
sound like THESE words?". A CTC acoustic model (wav2vec2) gives, for every 20 ms of audio, how likely each letter
is; this scores a candidate stretch of the script against the last few seconds of audio. Works on singing much
better than open transcription, because the words are already known.

The model part (emissions) lives in engines.py; this file is the scoring, numpy only, testable without a model.
"""
import numpy as np


def labels(text, vocab):
    """script words -> letter ids in the model's alphabet ('|' between words)"""
    sep = vocab.get("|", vocab.get(" "))
    out = []
    for w in text.split():
        ids = [vocab[c] for c in w.upper() if c in vocab]
        if ids:
            if out and sep is not None:
                out.append(sep)
            out += ids
    return out


def keyword_score(lp, ids, blank=0):
    """how well letter ids appear somewhere in the emissions lp [frames x letters] (log probs).
    Best path (Viterbi), free to start and end anywhere, each frame scored against the best letter of that frame,
    so 0 = perfect and more negative = worse. Returns (score per letter, end frame)."""
    T = lp.shape[0]
    L = len(ids)
    if T == 0 or L == 0:
        return -99.0, 0
    rel = lp - lp.max(axis=1, keepdims=True)              # <= 0; the best letter each frame scores 0
    ext = np.full(2 * L + 1, blank)
    ext[1::2] = ids
    S = len(ext)
    neg = -1e9
    v = np.full(S, neg)
    # can skip a blank only between two different letters
    skip_ok = np.zeros(S, bool)
    skip_ok[2:] = (ext[2:] != blank) & (ext[2:] != ext[:-2])
    best, best_t = neg, 0
    for t in range(T):
        e = rel[t, ext]
        stay = v
        step = np.concatenate(([neg], v[:-1]))
        jump = np.concatenate(([neg, neg], v[:-2]))
        jump = np.where(skip_ok, jump, neg)
        nv = np.maximum(np.maximum(stay, step), jump)
        nv[0] = max(nv[0], 0.0)                         # start fresh here (free start)
        nv[1] = max(nv[1], 0.0)
        v = nv + e
        end = max(v[-1], v[-2])
        if end > best:
            best, best_t = end, t
    return float(best) / L, best_t


def score_window(lp, vocab, script, lo, hi, span=6, blank=0):
    """{script word index: score} for stretches of `span` words ending at each word in lo..hi.
    Scaled like the word matcher's scores (0 .. ~6), so the two can be added."""
    out = {}
    for j in range(max(lo, span - 1), min(hi, len(script.words))):
        text = " ".join(w["w"] for w in script.words[j - span + 1:j + 1])
        ids = labels(text, vocab)
        if not ids:
            continue
        sc, t_end = keyword_score(lp, ids, blank)
        # it has to end near the end of the audio to say "we're HERE now"
        recent = 1.0 if t_end >= lp.shape[0] - 25 else 0.4
        s = max(0.0, 1.0 + sc / 2.5) * recent       # sc 0 -> 1, sc -2.5 per letter -> 0
        if s > 0.05:
            out[j] = round(s * 6, 3)
    return out
