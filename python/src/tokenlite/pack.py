"""Bundles just the files a task needs, without comments, blank runs or licence headers, under a token budget.
Files that do not fit are listed as outlines (from the map) so the AI still knows they exist."""
import math
import re

from .focus import focus_file
from .files import CODE, list_files, read_text
from .map import build_map
from .trim import estimate_tokens

HASH = re.compile(r"\.(py|sh|ya?ml|rb)$", re.I)


def js_round(x):
    """Math.round: halves round up, unlike Python's round()."""
    return math.floor(x + 0.5)


def slim(src, file):
    s = src.replace("\r\n", "\n")
    if HASH.search(file):
        s = re.sub(r"^\s*#(?!!).*$", "", s, flags=re.M)                       # whole-line # comments (keeps shebang)
    elif not re.search(r"\.(json|md|html)$", file, re.I):
        s = re.sub(r"^\s*/\*[\s\S]*?\*/\s*$", "", s, flags=re.M)              # whole-line /* */ blocks
        s = re.sub(r"^\s*//.*$", "", s, flags=re.M)                           # whole-line // comments
    if re.search(r"\.html$", file, re.I):
        s = re.sub(r"<!--[\s\S]*?-->", "", s)
    return re.sub(r"\n{3,}", "\n\n", re.sub(r"[ \t]+$", "", s, flags=re.M)).strip()


def pack(targets, budget=8000, root=None, focus=None, names=None):
    """focus: identifiers from the task. A Python/TS/JS file over its share of the budget then keeps the functions
    that name or mention them whole, and the rest as one-line signatures (see focus.py). names: plain task words that
    only match function names (or a whole _/camel part of one)."""
    files = [f for f in list_files(targets or ["."], root) if CODE.search(f)]
    items = []
    for f in files:
        src = read_text(f, root)
        if src is None:
            continue
        body = slim(src, f)
        items.append((f, src, body, estimate_tokens(body) + 10))
    parts, skipped, used, before = [], [], 0, 0
    for i, (f, src, body, t) in enumerate(items):
        before += estimate_tokens(src)
        if used + t > budget:
            first = not parts and not skipped
            note = ""
            if focus or names:
                avail = budget - used - 60                # what is left, less room for the === lines
                room = max(avail - sum(x[3] for x in items[i + 1:]), avail // (len(items) - i))
                room = max(200, room) if first else room
                r = focus_file(body, f, focus or [], room, names or []) if room >= 200 else None
                if r and "text" in r:
                    words = ", ".join(r["words"][:6]) + (f" +{len(r['words']) - 6}" if len(r["words"]) > 6 else "")
                    rest = "as signatures" if r["sigs"] else "left out"
                    head = f"focused on {words}: {r['kept']} of {r['defs']} functions whole, the rest {rest}; ~{t} tokens in full"
                    parts.append(f"=== {f} ({head}) ===\n{r['text']}")
                    used += estimate_tokens(r["text"]) + 10
                    continue
                if r:
                    note = "; --focus matched nothing here" if r["fail"] == "nothing" else "; the focused code alone is over the budget"
            if first:                                     # the first file alone is too big: include its start
                room = max(200, budget - 60) * 4
                parts.append(f"=== {f} (first {js_round(room / 4)} of ~{t} tokens; raise --budget for all of it{note}) ===\n{body[:int(room)]}")
                used = budget
                continue
            skipped.append(f)
            continue
        parts.append(f"=== {f} ===\n{body}")
        used += t
    text = "\n\n".join(parts)
    if skipped:
        outline = build_map(skipped, max_tokens=max(300, math.floor(budget * 0.15)), root=root)["text"]
        text += f"\n\n=== not included (over the {budget}-token budget); outline only ===\n{outline}"
    return {"text": text, "files": len(files), "included": len(parts), "before": before, "after": estimate_tokens(text)}
