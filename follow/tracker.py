"""Where are we in the script? Turns what the recognizers heard into a place (a word of the script) and how sure.

How it copes with live theatre:
  - changed words / paraphrase: words are matched by spelling and sound, rare words (names, places) count a lot
    and common ones hardly at all, and an extra or missing word only costs a little. A paraphrase that keeps a
    couple of the line's real words still lands on the line; one that keeps none just doesn't move us.
  - skipped lines: jumping ahead is allowed but costs more the further it goes; a big jump has to be seen twice
    in a row (or be a very strong match) before we move.
  - lines out of order / going back: small jumps back are allowed at a cost; bigger ones need confirming too.
  - ad-libs, applause, music without words: nothing matches well, so we hold where we are and say so.
Cues are never fired twice: that's the caller's job (core.py keeps which anchors were passed).
"""
from . import textnorm as tn

HYP = 16              # how many recent heard words are matched
GAP_HEARD = 0.3       # a heard word that isn't in the script (ad-lib, paraphrase, recognizer junk)
GAP_SCRIPT = 0.12     # a script word not heard (dropped by the recognizer, skipped) - plus a bit for rare words
MISMATCH = 0.2


class Heard:
    """the recent words one recognizer heard. Streaming ones send the utterance so far (final=False) and then
    the finished utterance (final=True); chunked ones send the text of their latest audio window (window=True)."""

    def __init__(self):
        self.done, self.now, self.seq, self.t = [], [], 0, 0.0

    def update(self, text, final=False, window=False, t=0.0):
        w = tn.words(text)
        if window:
            self.done, self.now = [], w
        elif final:
            self.done = (self.done + w)[-HYP * 2:]
            self.now = []
        else:
            self.now = w
        self.seq += 1
        self.t = t

    def recent(self):
        return (self.done + self.now)[-HYP:]


class Matcher:
    def __init__(self, script):
        self.s = script
        self.cache = {}

    def sim(self, a, b_i):
        b = self.s.words[b_i]
        k = (a, b["w"])
        v = self.cache.get(k)
        if v is None:
            v = self.cache[k] = tn.similar(a, b["w"], None, b["key"])
            if len(self.cache) > 200000:
                self.cache.clear()
        return v

    def scores(self, heard, lo, hi):
        """{script word index: how well the heard words line up ending there}. A local alignment (Smith-Waterman):
        heard words in order against script words in order, extra / missing words cost a little."""
        lo, hi = max(0, lo), min(len(self.s.words), hi)
        if not heard or hi <= lo:
            return {}
        H, W = len(heard), hi - lo
        prev = [0.0] * (W + 1)
        best = {}
        for i, h in enumerate(heard):
            cur = [0.0] * (W + 1)
            hw = 0.15 if h in tn.STOP else 1.0
            late = 0.06 * (H - 1 - i)                  # older heard words say less about where we are *now*
            for jj in range(1, W + 1):
                j = lo + jj - 1
                sw = self.s.words[j]
                sim = self.sim(h, j)
                m = prev[jj - 1] + (sim * sw["weight"] * hw if sim > 0 else -MISMATCH)
                v = max(0.0, m, prev[jj] - GAP_HEARD, cur[jj - 1] - GAP_SCRIPT - 0.08 * sw["weight"])
                cur[jj] = v
                if sim > 0 and v > 0 and v == m:
                    sc = v - late
                    if sc > best.get(j, 0):
                        best[j] = sc
            prev = cur
        return best


def jump_cost(d):
    """moving d words from where we are (d > 0 ahead)"""
    if 0 <= d <= 20:
        return 0.0
    if d > 20:
        return 0.4 + 0.004 * (d - 20)                  # skipped a line or more
    if d >= -6:
        return 0.25                                    # a word or two back (repeated a phrase)
    return 0.9 + 0.006 * (-d)                          # went back (lines out of order, a restart)


class Tracker:
    """keeps the place: pos (word index, -1 = before the first word), conf 0..1, state following / holding / lost"""
    MIN = 1.1          # a match must be at least this good (about two solid words) to move
    STRONG = 3.2       # good enough to jump far at once
    CONFIRM = 6        # a far jump seen again within this many words counts as confirmed

    def __init__(self, script, ahead=250, back=60):
        self.s, self.m = script, Matcher(script)
        self.ahead, self.back = ahead, back
        self.pos, self.conf, self.state, self.why = -1, 0.0, "waiting", ""
        self.pending = None           # (target, times seen)
        self.misses = 0

    def window(self):
        if self.state == "lost":
            return self.pos - 400, self.pos + 1500
        return self.pos - self.back, self.pos + self.ahead

    def set(self, pos):
        """the operator put us here (clicked a line / word)"""
        self.pos, self.conf, self.state, self.pending, self.misses = pos, 1.0, "following", None, 0
        self.why = "set by hand"

    def step(self, scores):
        """one update from the (combined) scores: maybe move. Returns True if the place changed."""
        if not scores:
            return False
        totals = {j: sc - jump_cost(j - self.pos) for j, sc in scores.items()}
        j = max(totals, key=totals.get)
        raw = scores[j]
        rival = max((t for k, t in totals.items() if abs(k - j) > 8), default=0.0)
        margin = totals[j] - rival
        if raw < self.MIN:
            self.misses += 1
            self.conf = max(0.0, self.conf * 0.85)
            self.state = "lost" if self.misses >= 12 else "holding"
            self.why = "nothing in the script matches what's being said"
            return False
        d = j - self.pos
        far = d > 25 or d < -6
        if far and raw < self.STRONG:
            if self.pending and abs(self.pending[0] - j) <= self.CONFIRM + max(0, d // 20):
                self.pending = (j, self.pending[1] + 1)
            else:
                self.pending = (j, 1)
            if self.pending[1] < 2:
                self.state, self.why = "holding", f"maybe {'ahead' if d > 0 else 'back'} {abs(d)} words: checking"
                self.conf = max(0.0, self.conf * 0.95)
                return False
        self.pending = None
        self.misses = 0
        moved = j != self.pos
        if d >= 0 or far or d < -2:          # tiny jitters back (re-hearing the same words) don't move us
            self.pos = j if (d >= 0 or far) else self.pos
        self.conf = round(max(0.0, min(1.0, raw / 3.0)) * max(0.35, min(1.0, margin / 1.5)), 3)
        self.state = "following"
        self.why = ("skipped ahead" if d > 25 else "went back" if d < -6 else "")
        return moved and self.pos == j
