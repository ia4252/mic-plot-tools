"""Read a show's script into lines and words the follower can track, and find where each cue goes in it.

The script is a plain text file (or a Word .docx) in the show's folder: shows/<Show>/script/script.txt.
The format is forgiving; see docs/FOLLOW.md. In short:

    PAGE 12                      a page number (also: "p. 12", "[p12]", "- 12 -")
    ACT ONE / SCENE 3 ...        headings: shown, not listened for
    WREN: Here's the line.       a speaker and their line (lines without NAME: carry on the last speaker)
    (He sits.)  [Lights shift]   stage directions: shown, not listened for
    SONG: Harbor Lights          the lines after this are sung, until END SONG
    ♪ Every rope and every sail  one sung line
    {GO 237}  {SQ 12}  {PQ 4}    a cue goes here (right after the word before it)
"""
import math, os, re, zipfile
from collections import Counter

from . import textnorm as tn

PAGE_RE = re.compile(r"^\s*(?:page|p\.?)\s*(\d+[a-z]?)\s*$|^\s*\[p\.?\s*(\d+[a-z]?)\]\s*$|^\s*[-–—]+\s*(\d+[a-z]?)\s*[-–—]+\s*$", re.I)
HEAD_RE = re.compile(r"^\s*(act|scene|prologue|entr'?acte|intermission|finale)\b.*$", re.I)
SPEAKER_RE = re.compile(r"^\s*([A-Z][A-Z0-9 .'&/-]{0,30}?)(?:\s*\(([^)]*)\))?\s*:\s*(.*)$")
ALONE_RE = re.compile(r"^\s*([A-Z][A-Z0-9 .'&/-]{0,30})(?:\s*\([^)]*\))?\s*$")
DIR_RE = re.compile(r"^\s*[(\[].*[)\]]\s*$")
ANCHOR_RE = re.compile(r"\{\s*(GO|QL|SQ|PQ|LQ|[A-Z]{1,4}Q)\s*([\d.]+)?\s*([^}]*)\}", re.I)
WORD_RE = re.compile(r"[A-Za-z0-9’']+")


def read_text(path):
    if path.lower().endswith(".docx"):
        with zipfile.ZipFile(path) as z:
            xml = z.read("word/document.xml").decode("utf-8", "replace")
        out = []
        for p in re.findall(r"<w:p[ >].*?</w:p>", xml, re.S):
            p = re.sub(r"<w:tab/>", "\t", p)
            p = re.sub(r"<w:br/>", "\n", p)
            t = "".join(re.findall(r"<w:t(?: [^>]*)?>([^<]*)</w:t>", p))
            out.append(t.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&apos;", "'"))
        return "\n".join(out)
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


def find_script(folder):
    d = os.path.join(folder, "script")
    if not os.path.isdir(d):
        return None
    for n in sorted(os.listdir(d)):
        if n.lower().endswith((".txt", ".docx")) and not n.startswith(("~$", ".")):
            return os.path.join(d, n)
    return None


class Script:
    """lines: [{kind: line|sung|dir|head|page, who, text, page, song, w0, w1}] (w0..w1 = this line's words)
    words: [{w, key, weight, line, span: (start, end) in the line's text}]
    anchors: [{kind, num, label, word}] - a cue goes right after words[word]"""

    def __init__(self, text, name=""):
        self.name = name
        self.lines, self.words, self.anchors = [], [], []
        self._parse(text)
        self._weigh()

    def _add_line(self, kind, text, who="", page="", song=""):
        line = dict(kind=kind, who=who, text=text, page=page, song=song, w0=len(self.words), w1=len(self.words))
        li = len(self.lines)
        if kind in ("line", "sung"):
            clean, pending = "", []
            pos = 0
            for m in ANCHOR_RE.finditer(text):             # {SQ 12} marks: take them out of the text, remember where
                clean += text[pos:m.start()]
                pending.append((len(clean), m))
                pos = m.end()
            clean += text[pos:]
            line["text"] = clean = re.sub(r"\s{2,}", " ", clean).strip() if pending else clean
            for m in WORD_RE.finditer(clean):
                for w in tn.words(m.group()):
                    self.words.append(dict(w=w, key=tn.sound_key(w), line=li, span=(m.start(), m.end())))
            # anchors go after the last word that starts before the mark
            for at, m in pending:
                k = max((i for i in range(line["w0"], len(self.words)) if self.words[i]["span"][0] < at), default=line["w0"] - 1)
                self.anchors.append(dict(kind=m.group(1).upper().replace("QL", "GO"), num=m.group(2) or "", label=m.group(3).strip(),
                                         word=k, manual=True))
            line["w1"] = len(self.words)
        else:
            for at in ANCHOR_RE.finditer(text):          # a mark on a line of its own: after the last word so far
                self.anchors.append(dict(kind=at.group(1).upper().replace("QL", "GO"), num=at.group(2) or "", label=at.group(3).strip(),
                                         word=len(self.words) - 1, manual=True))
            line["text"] = ANCHOR_RE.sub("", text).strip()
            if not line["text"]:
                return
        self.lines.append(line)

    def _parse(self, text):
        page, who, song = "", "", ""
        for raw in text.splitlines():
            s = raw.strip()
            if not s or s.startswith("#"):
                continue
            m = PAGE_RE.match(s)
            if m:
                page = next(g for g in m.groups() if g)
                self._add_line("page", f"page {page}", page=page)
                continue
            m = re.match(r"^\s*song\s*:\s*(.+)$", s, re.I)
            if m:
                song, who = m.group(1).strip(), ""        # who sings is written in the song (or not at all)
                self._add_line("head", "♪ " + song, page=page, song=song)
                continue
            if re.match(r"^\s*end\s+song\s*$", s, re.I):
                song = ""
                continue
            if ANCHOR_RE.fullmatch(s):
                self._add_line("mark", s, page=page)
                continue
            sp = SPEAKER_RE.match(s)
            if HEAD_RE.match(s) and len(s) < 80 and (not sp or HEAD_RE.match(sp.group(1))):
                self._add_line("head", s, page=page)
                continue
            if DIR_RE.match(s):
                self._add_line("dir", s, page=page)
                continue
            sung = bool(song)
            if s.startswith(("♪", "~")):
                sung, s = True, s.lstrip("♪~ ").strip()
            m = SPEAKER_RE.match(s)
            if m and not re.search(r"[a-z]", m.group(1)):
                who, s = m.group(1).strip().title(), m.group(3).strip()
                if not s:
                    continue
            elif ALONE_RE.match(s) and len(s.split()) <= 4 and not re.search(r"[a-z]", s):
                who = ALONE_RE.match(s).group(1).strip().title()       # NAME on its own line, the speech under it
                continue
            # a stage direction inside a line: (aside) - keep it in the text but don't listen for it
            self._add_line("sung" if sung else "line", s, who=who, page=page, song=song if sung else "")
        # words inside (...) in a line are directions: keep them shown, but they're never said
        for line in self.lines:
            if line["kind"] in ("line", "sung"):
                cut = [(m.start(), m.end()) for m in re.finditer(r"\([^)]*\)|\[[^\]]*\]", line["text"])]
                if cut:
                    for w in self.words[line["w0"]:line["w1"]]:
                        if any(a <= w["span"][0] < b for a, b in cut):
                            w["silent"] = True
        if any(w.get("silent") for w in self.words):
            self._drop_silent()

    def _drop_silent(self):
        keep = [i for i, w in enumerate(self.words) if not w.get("silent")]
        newi = {old: new for new, old in enumerate(keep)}
        self.words = [self.words[i] for i in keep]
        for line in self.lines:
            idx = [newi[i] for i in range(line["w0"], line["w1"]) if i in newi]
            line["w0"], line["w1"] = (idx[0], idx[-1] + 1) if idx else (len([1 for i in keep if i < line["w0"]]),) * 2
        for a in self.anchors:
            prev = [newi[i] for i in range(0, a["word"] + 1) if i in newi]
            a["word"] = prev[-1] if prev else -1

    def _weigh(self):
        """rare words say a lot about where we are; 'the' says nothing"""
        n = max(1, len(self.words))
        c = Counter(w["w"] for w in self.words)
        for w in self.words:
            if w["w"] in tn.STOP:
                w["weight"] = 0.15
            else:
                w["weight"] = round(min(2.0, 0.5 + 0.35 * math.log(n / c[w["w"]])), 3)
        for i, line in enumerate(self.lines):
            for w in self.words[line["w0"]:line["w1"]]:
                w["sung"] = line["kind"] == "sung"

    # ------------------------------------------------------------------ finding a phrase (for cues)
    def find(self, phrase, lo=0, hi=None, page=None):
        """where a quoted phrase ends in the script: (word index, score 0..1), or (None, 0)"""
        q = tn.words(phrase)
        if not q:
            return None, 0.0
        hi = len(self.words) if hi is None else hi
        qk = [tn.sound_key(w) for w in q]
        best, at = 0.0, None
        total = sum(1 if w not in tn.STOP else 0.3 for w in q)
        qs, qks = set(q), set(qk)          # only try ends near a word of the phrase (fast on a whole script)
        hits = [k for k in range(max(lo, 0), hi) if self.words[k]["w"] in qs or self.words[k]["key"] in qks]
        ends = sorted({e for k in hits for e in range(k, min(hi, k + 3))})
        for end in ends:
            # match the phrase backwards from this word
            s, j = 0.0, end
            for i in range(len(q) - 1, -1, -1):
                look = [k for k in range(j, max(j - 3, lo - 1), -1) if k >= 0]
                got = max(((tn.similar(q[i], self.words[k]["w"], qk[i], self.words[k]["key"]), k) for k in look), default=(0, j))
                if got[0] > 0.5:
                    s += got[0] * (1 if q[i] not in tn.STOP else 0.3)
                    j = got[1] - 1
            sc = s / total
            if page is not None and sc > 0:
                pg = self.lines[self.words[end]["line"]]["page"]
                if pg and str(pg).rstrip("ab") != str(page).rstrip("ab"):
                    try:
                        sc *= max(0.6, 1 - 0.1 * abs(int(re.sub(r"\D", "", pg)) - int(re.sub(r"\D", "", str(page)))))
                    except ValueError:
                        pass
            if sc > best + 1e-9:
                best, at = sc, end
        return at, round(best, 3)

    def to_json(self):
        return dict(name=self.name, lines=[{k: l[k] for k in ("kind", "who", "text", "page", "song", "w0", "w1")} for l in self.lines],
                    words=[[w["w"], w["line"], w["span"][0], w["span"][1]] for w in self.words], anchors=self.anchors)


def load(folder):
    p = find_script(folder)
    if not p:
        return None
    return Script(read_text(p), os.path.basename(p))
