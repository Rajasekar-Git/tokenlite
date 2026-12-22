"""pack --focus: when a Python or TypeScript/JavaScript file is over its share of the budget, keep the functions the
task is about whole and show the rest as one-line signatures, instead of cutting the file's tail off.
Line-based and pattern-based like the map, no parser. Same output as node/src/focus.js."""
import math
import re

from .map import PY, TS
from .trim import estimate_tokens

A = re.A
IDENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*", A)
FILE_EXT = {"py", "js", "ts", "tsx", "jsx", "mjs", "cjs", "md", "json", "html", "css", "scss", "txt", "csv", "yml",
            "yaml", "sh", "sql", "pdf", "png", "jpg", "xml", "toml", "ini", "cfg", "lock", "log"}


def parse_focus(s):
    """'week_sheet, csvResponse wages' -> ['week_sheet', 'csvResponse', 'wages'] (identifiers, first spelling kept)."""
    return _dedupe(m[0] for m in IDENT.finditer(s or "") if len(m[0]) >= 2)


def focus_from_text(text):
    """Identifiers from a task text: `backticked` names, snake_case, camelCase and the name in module.name."""
    found = []
    for m in re.finditer(r"`([^`\n]+)`", text, A):
        found += [(m.start(1) + x.start(), x[0]) for x in IDENT.finditer(m[1])]
    for m in IDENT.finditer(text):
        w = m[0]
        if (re.search(r"[A-Za-z]", w, A) and re.search(r"[A-Za-z0-9]_+[A-Za-z0-9]", w, A)) or re.search(r"[a-z][A-Z]", w, A):
            found.append((m.start(), w))
    for m in re.finditer(r"(?<![A-Za-z0-9_./])[A-Za-z_][A-Za-z0-9_]*\.([A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_(/])", text, A):
        if m[1].lower() not in FILE_EXT:
            found.append((m.start(1), m[1]))
    return _dedupe(w for _, w in sorted(found, key=lambda x: x[0]) if len(w) >= 2)


STOP = set("""about above after again against also among another because been before being below between both but
cannot could does doing done down during each either else even every from further gives give have having here
into itself just like made make many might more most much must need needs never only other ours over own please
right same shall should show shows since some still such than that their them then there these they this those
through under until upon very want were what when where which while whose will with within without would your
again added adds work works working page pages wrong fixed true false none null""".split())


def plain_words(text, skip=()):
    """Plain words of 4+ letters from a task text, for name matches only: 'week' finds week(), week_sheet, weekSheet."""
    seen = {w.lower() for w in skip}
    return _dedupe(w.lower() for w in re.findall(r"[A-Za-z]+", text, A)
                   if len(w) >= 4 and w.lower() not in STOP and w.lower() not in seen)


def name_parts(name):
    """week_sheet -> week, sheet;  weeklyCSVExport -> weekly, csv, export."""
    return [x.lower() for x in re.findall(r"[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+", name, A)]


def _dedupe(words):
    out, seen = [], set()
    for w in words:
        if w.lower() not in seen:
            seen.add(w.lower())
            out.append(w)
    return out


def u16(s):
    return len(s.encode("utf-16-le", "surrogatepass")) // 2


# ------------------------------------------------------------------ scanning: bracket depth and strings per line

def scan_py(lines):
    """For each line: bracket depth and whether a string is open where the line starts, and depth where it ends."""
    info, depth, q = [], 0, None
    for line in lines:
        start = {"depth": depth, "open": q is not None}
        i, n = 0, len(line)
        while i < n:
            c = line[i]
            if q:
                if c == "\\":
                    i += 2
                    continue
                if line.startswith(q, i):
                    i += len(q)
                    q = None
                    continue
                i += 1
                continue
            if c == "#":
                break
            if c in "'\"":
                q = c * 3 if line.startswith(c * 3, i) else c
                i += len(q)
                continue
            if c in "([{":
                depth += 1
            elif c in ")]}":
                depth = max(0, depth - 1)
            i += 1
        if q and len(q) == 1:                           # an unclosed one-line string ends with its line
            q = None
        start["end"] = depth
        info.append(start)
    return info


def scan_js(lines):
    info, depth, mode = [], 0, None
    for line in lines:
        start = {"depth": depth, "open": mode is not None}
        i, n, prev = 0, len(line), ""
        while i < n:
            c = line[i]
            if mode == "/*":
                if line.startswith("*/", i):
                    mode = None
                    i += 2
                    continue
                i += 1
                continue
            if mode:
                if c == "\\":
                    i += 2
                    continue
                if c == mode:
                    mode = None
                    prev = c
                i += 1
                continue
            if line.startswith("//", i):
                break
            if line.startswith("/*", i):
                mode = "/*"
                i += 2
                continue
            if c in "'\"`":
                mode = c
                i += 1
                continue
            if c == "/" and (prev == "" or prev in "(,=:[!&|?{};" or re.search(r"\breturn$", line[:i].rstrip(" \t"), A)):
                j, cls = i + 1, False                    # a regex literal: skip to its closing /
                while j < n:
                    if line[j] == "\\":
                        j += 2
                        continue
                    if line[j] == "[":
                        cls = True
                    elif line[j] == "]":
                        cls = False
                    elif line[j] == "/" and not cls:
                        break
                    j += 1
                if j < n:
                    i, prev = j + 1, "/"
                    continue
            if c in "([{":
                depth += 1
            elif c in ")]}":
                depth = max(0, depth - 1)
            if c not in " \t":
                prev = c
            i += 1
        if mode in ("'", '"'):
            mode = None
        start["end"] = depth
        info.append(start)
    return info


def first_at_depth0(text, target, py):
    """Index of the first `target` character outside strings and brackets, or -1."""
    depth, q, i, n = 0, None, 0, len(text)
    while i < n:
        c = text[i]
        if q:
            if c == "\\":
                i += 2
                continue
            if text.startswith(q, i):
                i += len(q)
                q = None
                continue
            i += 1
            continue
        if c in "'\"" or (c == "`" and not py):
            q = c * 3 if py and text.startswith(c * 3, i) else c
            i += len(q)
            continue
        if c == target and depth == 0:
            return i
        if c in "([{":
            depth += 1
        elif c in ")]}":
            depth = max(0, depth - 1)
        i += 1
    return -1


# ------------------------------------------------------------------ cutting a file into units

PY_CONT = re.compile(r"(else|elif|except|finally)\b", A)
JS_CONT = re.compile(r"(\.|\?|:|\+|-|\*|/|&|\||>|=>|,|=[^=])", A)
JS_CONT_END = re.compile(r"(=|,|\(|\+|-|\*|&|\||<|\?|:|=>)$", A)
PY_DEF = re.compile(r"(?:async[ \t]+)?def[ \t]+(\w+)", A)
PY_CLASS = re.compile(r"class[ \t]+(\w+)", A)
JS_CLASS = re.compile(r"(?:export[ \t]+)?(?:default[ \t]+)?(?:abstract[ \t]+)?class\b[ \t]*([A-Za-z_$][\w$]*)?", A)
JS_FN = re.compile(r"(?:export[ \t]+)?(?:default[ \t]+)?(?:async[ \t]+)?function\b[ \t]*\*?[ \t]*([A-Za-z_$][\w$]*)", A)
JS_ARROW = re.compile(r"(?:export[ \t]+)?(?:const|let|var)[ \t]+([A-Za-z_$][\w$]*)[ \t]*(?::[^=]+)?=[ \t]*(?:async[ \t]+)?"
                      r"(?:function\b|\(|[A-Za-z_$][\w$]*[ \t]*=>)", A)
MODS = r"(?:(?:public|private|protected|static|async|readonly|override|abstract|declare|get|set)[ \t]+)*"
JS_METHOD = re.compile(MODS + r"\*?[ \t]*#?([A-Za-z_$][\w$]*)[ \t]*[?!]?[ \t]*(?:<[^>]*>)?[ \t]*\(", A)
JS_PROP_FN = re.compile(MODS + r"#?([A-Za-z_$][\w$]*)[ \t]*[?!]?[ \t]*(?::[^=]+)?=[ \t]*(?:async[ \t]+)?"
                        r"(?:\(|[A-Za-z_$][\w$]*[ \t]*=>)", A)
ASSIGN = re.compile(r"(?:export[ \t]+)?(?:const|let|var|type|interface|enum)?[ \t]*([A-Za-z_$][\w$]*)", A)
KEYWORDS = {"if", "for", "while", "switch", "return", "catch", "function", "new", "await", "typeof", "super"}


def _indent(line):
    return len(line) - len(line.lstrip(" \t"))


def _starts(lines, info, lo, hi, py, depth, indent=None):
    """Line numbers in [lo, hi) where a new statement starts at this bracket depth (and indent, for Python)."""
    out, last = [], ""
    for j in range(lo, hi):
        line = lines[j]
        if not line.strip(" \t"):
            continue
        body = line.lstrip(" \t")
        ok = info[j]["depth"] == depth and not info[j]["open"]
        if py:
            ok = ok and _indent(line) == indent and not PY_CONT.match(body) and not last.endswith("\\")
        else:
            ok = ok and not JS_CONT.match(body) and not JS_CONT_END.search(last)
        if ok:
            out.append(j)
        last = line.rstrip(" \t")
    return out


DECOS = re.compile(r"^(@[\w.$]+(?:\([^()]*\))?[ \t]*)+", A)


def _is_deco(line, py):
    """A line that is only decorators (the statement they decorate comes next)."""
    b = line.lstrip(" \t")
    if not b.startswith("@"):
        return False
    rest = DECOS.sub("", b)
    return py or rest == "" or rest[0] in "@("


def _statements(lines, starts, hi, py):
    """[start, end, head] spans; decorator lines join the statement after them (head = its first own line)."""
    out, pend = [], None
    for k, s in enumerate(starts):
        e = starts[k + 1] if k + 1 < len(starts) else hi
        if _is_deco(lines[s], py) and k + 1 < len(starts):
            pend = s if pend is None else pend
            continue
        out.append([s if pend is None else pend, e, s])
        pend = None
    return out


def _own(line, py):
    """The statement's text without indent and (JS) decorators written on the same line."""
    b = line.lstrip(" \t")
    return b if py else DECOS.sub("", b)


def segment(lines, py):
    """Units in file order: header, def, cls, other, end (closing brace of a JS class). None if there is no def/class."""
    info = scan_py(lines) if py else scan_js(lines)
    n = len(lines)
    top = _statements(lines, _starts(lines, info, 0, n, py, 0, 0), n, py)
    units = []
    for s, e, h in top:
        body = _own(lines[h], py)
        cm = PY_CLASS.match(body) if py else JS_CLASS.match(body)
        fm = PY_DEF.match(body) if py else (JS_FN.match(body) or JS_ARROW.match(body))
        if cm:
            _class(lines, info, py, s, e, h, cm[1] or "", units)
        elif fm and py and _class(lines, info, py, s, e, h, fm[1], units, 2):
            pass                                      # def register(app): with @app.route handlers inside, split like a class
        elif fm:
            units.append({"kind": "def", "name": fm[1], "s": s, "e": e, "h": h, "parent": -1})
        else:
            am = ASSIGN.match(body)
            units.append({"kind": "other", "name": am[1] if am else "", "s": s, "e": e, "h": h, "parent": -1})
    first = next((k for k, u in enumerate(units) if u["kind"] in ("def", "cls")), -1)
    if first < 0:
        return None
    for u in units[first:]:                           # the units before `first` become the header: renumber parents
        if u["parent"] >= 0:
            u["parent"] += 1 - first
    head = {"kind": "header", "name": "", "s": 0, "e": units[first]["s"], "h": 0, "parent": -1}
    return [head] + units[first:]


def _class(lines, info, py, s, e, c, name, units, min_defs=0):
    """Splits a class (or, with min_defs, a Python function holding that many functions) into its members.
    Returns False, adding nothing, when it has fewer than min_defs functions inside."""
    ci, units, out = len(units), [], units
    hdr = next((j for j in range(c, e) if (info[j]["end"] == 0 if py else info[j]["end"] >= 1)), e - 1)
    cls = {"kind": "cls", "name": name, "s": s, "e": e, "h": c, "hdr": hdr, "parent": -1}
    units.append(cls)
    close = e
    if not py:
        close = max((j for j in range(hdr + 1, e) if lines[j].strip(" \t")), default=-1)
        if close < 0 or info[close]["depth"] < 1:
            return _done(out, units, min_defs)
    body_lo = hdr + 1
    if py:
        ind = next((_indent(lines[j]) for j in range(body_lo, e)
                    if lines[j].strip(" \t") and info[j]["depth"] == 0 and not info[j]["open"]), None)
        if ind is None or ind == 0:
            return _done(out, units, min_defs)
        starts = _starts(lines, info, body_lo, e, True, 0, ind)
    else:
        starts = _starts(lines, info, body_lo, close, False, 1)
    if not starts:
        return _done(out, units, min_defs)
    cls["e"] = starts[0]
    for ms, me, h in _statements(lines, starts, close, py):
        b = _own(lines[h], py)
        m = PY_DEF.match(b) if py else (JS_METHOD.match(b) or JS_PROP_FN.match(b))
        if m and m[1] not in KEYWORDS:
            units.append({"kind": "def", "name": m[1], "s": ms, "e": me, "h": h, "parent": ci})
        else:
            am = ASSIGN.match(b)
            units.append({"kind": "other", "name": am[1] if am else "", "s": ms, "e": me, "h": h, "parent": ci})
    if not py:
        units.append({"kind": "end", "name": "", "s": close, "e": e, "h": close, "parent": ci})
    return _done(out, units, min_defs)


def _done(out, units, min_defs):
    if sum(1 for u in units if u["kind"] == "def") < min_defs:
        return False
    out.extend(units)
    return True


# ------------------------------------------------------------------ outlines

def _collapse(s):
    s = re.sub(r"[ \t]*\n[ \t]*", " ", s)
    s = re.sub(r"([(\[]) ", r"\1", s)
    return re.sub(r",? ([)\]])", r"\1", s)


def outline(u, lines, py):
    h, line = u["h"], lines[u["h"]]
    ind = line[:_indent(line)]
    if u["kind"] == "cls":
        return ind + _collapse("\n".join(lines[h:u["hdr"] + 1]).strip(" \t"))
    if u["kind"] == "def":
        text = "\n".join(lines[h:u["e"]])
        k = first_at_depth0(text, ":" if py else "{", py)
        if k >= 0:
            sig = _collapse(text[:k].strip(" \t")).rstrip(" \t")
            return ind + sig + (": ..." if py else " { ... }")
    more = any(x.strip(" \t") for x in lines[h + 1:u["e"]])
    return ind + line.strip(" \t") + (" ..." if more else "")


# ------------------------------------------------------------------ choosing what to keep

def focus_file(body, file, words, room, names=()):
    """words match names and bodies; names (plain task words) only match a whole name or a whole _/camel part of it.
    -> {"text", "kept", "defs", "words", "sigs"} or {"fail": "nothing" | "too big"} or None (not Python/TS/JS)."""
    py = bool(PY.search(file))
    if not py and not TS.search(file):
        return None
    lines = body.split("\n")
    units = segment(lines, py)
    if not units:
        return {"fail": "nothing"}
    res = [(w, re.compile(r"\b" + w + r"\b", re.I | A)) for w in words]
    lw = {w.lower() for w in words}
    texts = ["\n".join(lines[u["s"]:u["e"]]) for u in units]
    tier, score, used_words, named = [0] * len(units), [0] * len(units), [], set()
    for k, u in enumerate(units):
        if u["kind"] in ("def", "cls") and u["name"].lower() in lw:
            tier[k] = 1
        elif u["kind"] in ("def", "cls", "other"):
            hits = [w for w, r in res if r.search(texts[k])]
            parts = name_parts(u["name"]) if u["kind"] != "other" else []
            nhits = [w for w in names if w in parts or w == u["name"].lower()]
            named.update(nhits)
            if hits or nhits:
                tier[k], score[k] = (2 if u["kind"] != "other" else 4), len(hits) + len(nhits)
    for k, u in enumerate(units):                     # a class named in the focus: all of it
        if u["parent"] >= 0 and tier[u["parent"]] == 1 and units[u["parent"]]["kind"] == "cls":
            tier[k] = 1
    for w, r in res:
        if any(tier[k] in (1, 2) and r.search(texts[k]) for k in range(len(units))):
            used_words.append(w)
    used_words += [w for w in names if w in named]
    if not any(t in (1, 2) for t in tier):
        return {"fail": "nothing"}
    comment = "#" if py else "//"
    hb = room // 4                                    # the module header gets at most a quarter of the room
    head = lines[units[0]["s"]:units[0]["e"]]
    if estimate_tokens("\n".join(head)) > hb:
        cut, size = [], 0
        for x in head:
            size += u16(x) + 1
            if math.ceil(size / 4) > hb:
                break
            cut.append(x)
        head = cut + [comment + " … module header cut …"]

    def render(kept, sigs):
        out, run, ind = list(head), [], ""

        def flush():
            hidden = sum(1 for _, h in run if h or not sigs)   # a one-line statement shown as it is hides nothing
            if hidden:
                out.append(f"{ind}{comment} … {hidden} {'outlined' if sigs else 'left out'} (not focused) …")
            if sigs:
                out.extend(x for x, _ in run)
            run.clear()

        for k in range(1, len(units)):
            u = units[k]
            if k in kept:
                flush()
                out.extend(lines[u["s"]:u["e"]])
            elif u["kind"] == "end":
                if sigs or u["parent"] in kept:
                    flush()
                    out.extend(lines[u["s"]:u["e"]])
            else:
                if not run:
                    ind = lines[u["h"]][:_indent(lines[u["h"]])]
                o = outline(u, lines, py)
                run.append((o, o.strip(" \t") != "\n".join(x.strip(" \t") for x in lines[u["s"]:u["e"]] if x.strip(" \t"))))
        flush()
        return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).rstrip("\n")

    order1 = [k for k in range(len(units)) if tier[k] == 1]
    order2 = sorted((k for k in range(len(units)) if tier[k] == 2), key=lambda k: (-score[k], k))
    order4 = [k for k in range(len(units)) if tier[k] == 4]
    by_name = {}
    for k, u in enumerate(units):
        if u["kind"] == "def":
            by_name.setdefault(u["name"], []).append(k)

    def choose(sigs):
        kept = set()

        def add(k):
            nonlocal kept
            if k in kept:
                return
            cand = kept | {k}
            p = units[k]["parent"]
            if p >= 0:
                cand.add(p)
            if estimate_tokens(render(cand, sigs)) <= room:
                kept = cand

        for k in order1 + order2:
            add(k)
        n_focus = sum(1 for k in kept if tier[k] in (1, 2))
        callees = []
        for k in sorted(kept):
            if tier[k] in (1, 2) and units[k]["kind"] == "def":
                for name, ks in by_name.items():
                    if re.search(r"\b" + re.escape(name) + r"[ \t]*\(", texts[k], A):
                        callees += [j for j in ks if j != k and j not in kept]
        for k in sorted(set(callees)) + order4:
            add(k)
        return kept, n_focus

    best_sigs, (kept, nf) = True, choose(True)
    if estimate_tokens(render(set(), True)) > room or nf < sum(1 for t in tier if t in (1, 2)):
        k2, nf2 = choose(False)
        if nf2 > nf:
            best_sigs, kept, nf = False, k2, nf2
    if not nf:
        return {"fail": "too big"}
    defs = [k for k, u in enumerate(units) if u["kind"] == "def"]
    return {"text": render(kept, best_sigs), "kept": sum(1 for k in defs if k in kept), "defs": len(defs),
            "words": used_words, "sigs": best_sigs}
