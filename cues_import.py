#!/usr/bin/env python3
"""
cues_import.py - put a sound / projection cue sheet into a show's PLOT INPUT (its sq and pq columns).

    python3 cues_import.py "shows/My Show" "Cue sheet.xlsx"            show where each cue would go
    python3 cues_import.py "shows/My Show" "Cue sheet.xlsx" --write    put them in (old PLOT INPUT -> backups/)

The cue sheet: an .xlsx (first tab) or .csv with a header row. Columns are found by name:
  page      script page of the cue                         (Page, Pg, Script page)
  number    cue number: 1, 0.5, 6.75, or SQ12 / PQ3        (Cue Number, Number, #, Q)
  act       act number (optional)                          (Act)
  when      what you take it on (optional)                 (Cue, GO, When, Trigger)
  what      what it is                                     (Sound, What, Description, Effect, Content)
  type      Sound / Projection / SQ / PQ (optional)        (Type, Dept)
A cue is a projection cue (PQ) when its type says so, its number starts with PQ, or its "what" starts with
"projection" or "video". Otherwise it's a sound cue (SQ). The cue sheet replaces every
SQ / PQ line in the PLOT INPUT; cues of other types are left alone.

Which scene a cue goes in:
  1. a cue number the show already has stays in its scene (re-importing an updated sheet keeps your placement);
  2. otherwise the last scene starting at or before its page (the act and the "when" text break ties);
  3. you can move any of them (--move SQ12=215, or in the app) before writing.
Each cue is written as   SQ12: Thunder (2.41)   = number: what (act.page). Cues next to each other with the
same text and the same GO in the same scene are combined: SQ8-11: Rifle shot x4 (2.86).
"""
import argparse, csv, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import openpyxl
import plot_io, quick, settings_io

HEADS = {"page": ("page", "pg", "script page", "pg.", "p."), "number": ("cue number", "cue #", "cue no", "cue no.", "number", "#", "q", "cue"),
         "act": ("act",), "when": ("cue", "go", "when", "trigger", "go point", "standby", "cue line"),
         "what": ("sound", "what", "description", "effect", "content", "projection", "name", "sound / projection"),
         "type": ("type", "dept", "department")}
PQ_WORDS = re.compile(r"\b(projection|projector|video|proj\.?)\b", re.I)


def text(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def num_text(v):
    """0.5 -> '0.5', 1.0 -> '1', '6.75' -> '6.75'"""
    t = text(v)
    try:
        f = float(t)
        return str(int(f)) if f.is_integer() else ("%g" % f)
    except ValueError:
        return t


def read_rows(path):
    if path.lower().endswith(".csv"):
        with open(path, newline="", encoding="utf-8-sig") as f:
            return [list(r) for r in csv.reader(f)]
    wb = openpyxl.load_workbook(path, data_only=True)
    return [list(r) for r in wb.worksheets[0].iter_rows(values_only=True)]


def find_columns(rows):
    """(header row index, {field: column})"""
    for hi, row in enumerate(rows[:15]):
        names = [text(c).lower().rstrip(":") for c in row]
        col = {}
        for field in ("page", "act", "type", "number", "when", "what"):     # exact names first
            for i, n in enumerate(names):
                if n in HEADS[field] and i not in col.values() and field not in col:
                    if field == "number" and n == "cue" and any(x in HEADS["number"] and x != "cue" for x in names):
                        continue          # "Cue" is the GO when there's also a "Cue Number" column
                    if field == "when" and n == "cue" and col.get("number") == i:
                        continue
                    col[field] = i
        if "number" in col and ("what" in col or "when" in col):
            return hi, col
    raise ValueError("couldn't find the header row: it needs a cue number column and a description (Sound / What) column")


def read_cues(path):
    rows = read_rows(path)
    hi, col = find_columns(rows)
    get = lambda r, k: text(r[col[k]]) if k in col and col[k] < len(r) else ""
    out = []
    for r in rows[hi + 1:]:
        n, what, when = get(r, "number"), get(r, "what"), get(r, "when")
        if not n and not what:
            continue
        typ = get(r, "type").upper()
        m = re.match(r"^\s*(SQ|PQ|LQ)\s*([\d.]+(?:\s*-\s*[\d.]+)?)", n, re.I)
        if m:
            kind, number = m.group(1).upper(), m.group(2).replace(" ", "")
        else:
            number = num_text(n)
            if typ.startswith(("PQ", "PROJ", "VID")):
                kind = "PQ"
            elif typ.startswith(("SQ", "SOUND", "AUDIO", "QLAB")) or not typ:
                kind = "PQ" if PQ_WORDS.search(what) else "SQ"
            else:
                kind = "SQ"
        desc = re.sub(r"^\s*(fade\s+)?(projection|video|proj\.?)\s*:\s*", lambda m: "Fade " if m.group(1) else "", what, flags=re.I).strip()
        desc = desc[:1].upper() + desc[1:]
        page = num_text(get(r, "page"))
        act = num_text(get(r, "act"))
        out.append(dict(kind=kind, number=number, what=desc, when=when, page=page, act=act,
                        key=f"{kind}{number}"))
    return out


# ------------------------------------------------------------------ placing cues in scenes
def words(t):
    return {w for w in re.findall(r"[a-z']{3,}", t.lower()) if w not in ("the", "and", "after", "with", "when", "they", "starts")}


def existing_cues(d, nums):
    """cue key -> QL number, for SQ / PQ lines already in the plot (SQ8-11 counts for 8, 9, 10, 11)"""
    cols = [i for i, c in enumerate(d["columns"]) if c["kind"] in ("sq", "pq", "cue")]
    have = {}
    for r, n in zip(d["rows"], nums):
        if n is None:
            continue
        for i in cols:
            for line in str(r[i]).split("\n"):
                m = re.match(r"^\s*(SQ|PQ)\s*([\d.]+)(?:\s*-\s*([\d.]+))?", line, re.I)
                if not m:
                    continue
                k = m.group(1).upper()
                main = line.split(" | ")[0]
                what = re.sub(r"\s*\([\d.]+\)\s*$", "", main.split(":", 1)[1]).strip() if ":" in main and not m.group(3) else ""
                have.setdefault(f"{k}{num_text(m.group(2))}", (n, what))
                if m.group(3):
                    a, b = float(m.group(2)), float(m.group(3))
                    x = a
                    while x <= b and (b - a) < 50:
                        have.setdefault(f"{k}{num_text(x)}", (n, ""))
                        x += 1
    return have


def scenes_of(d, nums):
    cols = {c["kind"]: i for i, c in enumerate(d["columns"]) if c["kind"] != "ch"}
    out, prev_act = [], "1"
    for r, n in zip(d["rows"], nums):
        if n is None:
            continue
        g = lambda k: str(r[cols[k]]).strip() if k in cols else ""
        act = g("act") or prev_act
        prev_act = act
        pg = g("page")
        out.append(dict(n=n, title=g("scene"), act=act, page=float(pg) if re.fullmatch(r"\d+(\.\d+)?", pg) else None,
                        text=" ".join([g("scene"), g("cue"), g("notes")])))
    return out


def place(cues, d, nums, moves=None):
    """decide each cue's scene. Adds n (QL) and why ('kept' / 'page' / 'page+text' / 'moved' / 'no page')."""
    moves = moves or {}
    have = existing_cues(d, nums)
    sc = scenes_of(d, nums)
    for c in cues:
        if c["key"] in moves:
            c["n"], c["why"] = int(moves[c["key"]]), "moved"
            continue
        if c["key"] in have:
            c["n"], c["why"] = have[c["key"]][0], "kept"
            if have[c["key"]][1].lower() == c["what"].lower():
                c["what"] = have[c["key"]][1]          # same words: keep how the plot writes it
            continue
        try:
            p = float(c["page"])
        except ValueError:
            c["n"], c["why"] = None, "no page"
            continue
        before = [s for s in sc if s["page"] is not None and s["page"] <= p]
        if not before:
            c["n"], c["why"] = (sc[0]["n"] if sc else None), "page"
            continue
        top = max(s["page"] for s in before)
        cands = [s for s in before if s["page"] == top]
        if len(cands) > 1 and c["act"]:
            same = [s for s in cands if str(s["act"]) == c["act"]]
            cands = same or cands
        best, why = cands[-1] if len(cands) == 1 else cands[0], "page"
        w = words(c["when"] + " " + c["what"])
        near = [s for s in before if s["page"] >= top - 2]          # the "when" text can point to a scene just before
        scored = sorted(((len(w & words(s["text"])), -abs((s["page"] or 0) - p), s) for s in near), key=lambda t: (t[0], t[1]))
        if scored and scored[-1][0] >= 2:
            best, why = scored[-1][2], "page+text"
        c["n"], c["why"] = best["n"], why
    return cues


def lines_for(cues):
    """QL -> {'sq': [lines], 'pq': [lines]}, combining runs of identical cues"""
    out = {}
    for c in cues:
        if c.get("n") is None:
            continue
        out.setdefault(c["n"], {"sq": [], "pq": []})[c["kind"].lower()].append(c)
    res = {}
    for n, kinds in out.items():
        res[n] = {}
        for k, cs in kinds.items():
            text_lines, i = [], 0
            while i < len(cs):
                j = i
                while (j + 1 < len(cs) and cs[j + 1]["what"].lower() == cs[i]["what"].lower() and cs[j + 1]["when"] == cs[i]["when"]
                       and re.fullmatch(r"\d+", cs[j]["number"]) and re.fullmatch(r"\d+", cs[j + 1]["number"])
                       and int(cs[j + 1]["number"]) == int(cs[j]["number"]) + 1):
                    j += 1
                c = cs[i]
                where = f" ({c['act']}.{c['page']})" if c["act"] and c["page"] else (f" (p{c['page']})" if c["page"] else "")
                if j > i:
                    text_lines.append(f"{k.upper()}{c['number']}-{cs[j]['number']}: {c['what']} x{j - i + 1}{where}" + (f" | {c['when']}" if c["when"] else ""))
                else:
                    text_lines.append(f"{k.upper()}{c['number']}: {c['what']}{where}" + (f" | {c['when']}" if c["when"] else ""))
                i = j + 1
            res[n][k] = "\n".join(text_lines)
    return res


def plan(folder, sheet, moves=None):
    plot = plot_io.find_plot(folder)
    if not plot:
        raise ValueError("this show has no PLOT INPUT yet")
    d = plot_io.read(plot)
    first = settings_io.run_file(os.path.join(folder, "show_settings.py"))["FIRST_SCENE"]
    nums = quick.numbers(d, first)
    cues = place(read_cues(sheet), d, nums, moves)
    new = lines_for(cues)
    idx = {c["kind"]: i for i, c in enumerate(d["columns"]) if c["kind"] != "ch"}
    changes = []
    for r, n in zip(d["rows"], nums):
        if n is None:
            continue
        title = r[idx["scene"]]
        for k in ("sq", "pq"):
            old = str(r[idx[k]]).strip() if k in idx else ""
            nw = new.get(n, {}).get(k, "")
            if old != nw:
                changes.append(dict(n=n, title=title, kind=k, old=old, new=nw))
    scenes = [dict(n=n, title=r[idx["scene"]], page=r[idx["page"]] if "page" in idx else "") for r, n in zip(d["rows"], nums) if n is not None]
    return dict(cues=cues, changes=changes, scenes=scenes, plot=plot, data=d, nums=nums, new=new)


def write(folder, sheet, moves=None):
    p = plan(folder, sheet, moves)
    d, nums, new = p["data"], p["nums"], p["new"]
    for k in ("sq", "pq"):
        quick.col_of(d, k)          # adds the column if the plot doesn't have it
    idx = {c["kind"]: i for i, c in enumerate(d["columns"]) if c["kind"] != "ch"}
    for r, n in zip(d["rows"], nums):
        if n is not None:
            for k in ("sq", "pq"):
                r[idx[k]] = new.get(n, {}).get(k, "")
    bak = plot_io.write(p["plot"], d, d["mtime"])
    n_cues = sum(1 for c in p["cues"] if c.get("n") is not None)
    quick.log(folder, f"Cue sheet {os.path.basename(sheet)}: {n_cues} sound / projection cues put in ({len(p['changes'])} scene cells changed)", bak)
    return p, bak


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("show", help="the show folder, e.g. shows/My Show")
    ap.add_argument("sheet", help="the cue sheet (.xlsx or .csv)")
    ap.add_argument("--write", action="store_true", help="put the cues in the PLOT INPUT (the old one goes to backups/)")
    ap.add_argument("--move", action="append", default=[], help="put a cue in another scene: SQ12=215 (repeatable)")
    a = ap.parse_args()
    folder = os.path.abspath(a.show)
    moves = dict(m.upper().split("=", 1) for m in a.move)
    p = (write(folder, a.sheet, moves)[0] if a.write else plan(folder, a.sheet, moves))
    title = {s["n"]: s["title"] for s in p["scenes"]}
    for c in p["cues"]:
        print(f"{c['key']:8} p{c['page']:>4}  -> " + (f"QL {c['n']} {title.get(c['n'], '')[:30]:30} ({c['why']})" if c.get("n") else "NOT PLACED (no page)")
              + f"  {c['what']}")
    print(f"\n{len(p['changes'])} scene cells {'changed' if a.write else 'would change'}:")
    for ch in p["changes"]:
        print(f"  QL {ch['n']} {ch['title'][:28]:28} {ch['kind']}: {ch['old'].replace(chr(10), ' / ') or '—'}  ->  {ch['new'].replace(chr(10), ' / ') or '—'}")
    if a.write:
        print("\nwrote the PLOT INPUT. Make the sheets again to see them (python3 make_sheets.py ...).")


if __name__ == "__main__":
    main()
