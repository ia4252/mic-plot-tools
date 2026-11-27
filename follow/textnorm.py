"""Word handling for following a script: normalize words, a sound-alike key, how alike two words are.

Speech recognizers get names and odd words wrong in ways that *sound* right ("Wren" -> "rain"), and they
write numbers as digits. So words are compared by spelling and by a rough sound-alike key, and numbers become
words first. Pure Python, no packages.
"""
import re
from difflib import SequenceMatcher

_ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen " \
        "seventeen eighteen nineteen".split()
_TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()


def number_words(n):
    """1997 -> nineteen ninety seven (years), 250 -> two hundred fifty"""
    if n < 20:
        return _ONES[n]
    if n < 100:
        return _TENS[n // 10] + ("" if n % 10 == 0 else " " + _ONES[n % 10])
    if 1100 <= n < 2000 or 2010 <= n < 2100:          # said like a year
        hi, lo = divmod(n, 100)
        return number_words(hi) + " " + ("hundred" if lo == 0 else ("oh " + _ONES[lo] if lo < 10 else number_words(lo)))
    if n < 1000:
        h, r = divmod(n, 100)
        return _ONES[h] + " hundred" + ("" if r == 0 else " " + number_words(r))
    if n < 1000000:
        t, r = divmod(n, 1000)
        return number_words(t) + " thousand" + ("" if r == 0 else " " + number_words(r))
    return str(n)


_CONTRACT = {"n't": " not", "'re": " are", "'ll": " will", "'ve": " have", "'m": " am", "'d": " would"}


def words(text):
    """'Don't stop, 1969!' -> ['do', 'not', 'stop', 'nineteen', 'sixty', 'nine']"""
    t = text.lower().replace("’", "'").replace("‘", "'")
    t = re.sub(r"(\w)'s\b", r"\1s", t)               # Wren's -> wrens (said the same)
    for k, v in _CONTRACT.items():
        t = t.replace(k, v)
    t = re.sub(r"\d+", lambda m: " " + number_words(int(m.group())) + " " if len(m.group()) < 7 else " ", t)
    t = t.replace("&", " and ")
    return re.findall(r"[a-z]+", t)


def sound_key(w):
    """a rough sound-alike key (a cut-down Metaphone): wren / rain -> RN"""
    w = re.sub(r"[^a-z]", "", w.lower())
    if not w:
        return ""
    for a, b in (("^kn", "n"), ("^gn", "n"), ("^wr", "r"), ("^ps", "s"), ("^x", "s"), ("^wh", "w"),
                 ("mb$", "m"), ("ph", "f"), ("gh(?=[^aeiouy]|$)", ""), ("ck", "k"), ("sch", "sk"), ("tch", "ch"),
                 ("c(?=[iey])", "s"), ("dg(?=[iey])", "j"), ("g(?=[iey])", "j"), ("c", "k"), ("q", "k"), ("x", "ks"),
                 ("z", "s"), ("v", "f"), ("th", "0"), ("sh", "x"), ("ch", "x"), ("d", "t"), ("b", "p"), ("([a-z])\\1+", r"\1")):
        w = re.sub(a, b, w)
    head, rest = w[0], w[1:]
    rest = re.sub(r"[aeiouyhw]", "", rest)
    head = "A" if head in "aeiouy" else head
    return (head + rest).upper()


def similar(a, b, ka=None, kb=None):
    """how alike two recognized/script words are, 0..1 (same word 1, sounds the same 0.85, close spelling less)"""
    if a == b:
        return 1.0
    ka = ka if ka is not None else sound_key(a)
    kb = kb if kb is not None else sound_key(b)
    if ka and ka == kb and min(len(a), len(b)) >= 3:
        return 0.85
    if min(len(a), len(b)) < 4:
        return 0.0
    r = SequenceMatcher(None, a, b).ratio()
    return 0.0 if r < 0.72 else round((r - 0.72) / 0.28 * 0.7, 3)


# common words count for little: a match on "the" says almost nothing about where we are
STOP = set("""a an the and or but if of to in on at by for with from up out is are was were be been being am do does did
not no so as it its this that these those there here he she they we you i me my your our his her their them him us
what who when where why how all any just now then than too very can will would should could have has had go going
oh ah yeah hey well like get got gonna wanna o""".split())
