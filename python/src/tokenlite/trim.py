"""Shrinks build/test logs before they go to a paid AI: keeps errors and their context, drops noise,
and groups the same error repeated across many files. Pure Python standard library, no model, no network.
Same rules as the Node version (node/src/trim.js)."""
import re

A = re.A  # ASCII \w, \d and \b, as in JavaScript
ERR = re.compile(r"(error|exception|traceback|failed|failure|panic|fatal|assert|cannot |is undefined|not found|ERR!|\bFAIL\b|expected .+ to "
                 r"|^\s*[✕✖×●]\s|^\s*(Expected|Received):)|\b(E\d{3,4}|TS\d{4}|NG\d{4})\b", re.I | A)
SUMMARY = re.compile(r"^\s*(Tests?:|Test Suites:|Snapshots:|Executed \d+ of \d+|TOTAL:|=+ .*\b(passed|failed|error)s?\b.* =+$|Ran \d+ tests? in"
                     r"|FAILED \(|OK( \(|$)|\d+ (passing|failing|pending)\b|Found \d+ errors?|✖ \d+ problems?|Build at:"
                     r"|Error: Process completed with exit code)", re.I | A)
NOISE_FRAME = re.compile(r"(node_modules|site-packages|dist-packages|<frozen |internal/|node:internal)")
PROGRESS = re.compile(r"^\s*(\d{1,3}%|[#=>\-.\s]{10,}|\[[#=\s>-]+\])\s*$|\.\.\.\s*\d{1,3}%\s*$"
                      r"|^\s*[-|\\/]\s+(Generating|Building|Compiling|Bundling)\b", re.I | A)
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
LOC = re.compile(r"(?:[A-Za-z]:)?[\w@./\\-]+\.(?:tsx?|jsx?|mjs|cjs|py|html|s?css|json|vue)(?:[:(]\d+(?:[:,]\d+)?\)?)?", A)
CODE_ID = re.compile(r"\b(TS\d{4}|NG\d{4,5}|E\d{3,4}|[A-Z]\d{3,4})\b", A)
LEAD = re.compile(r"^[\s:\-–]*(error|warning)?(\s+in)?[\s:\-–]*", re.I | A)
KEEP_EACH = 2                                   # full copies kept of each repeated error


def estimate_tokens(s: str) -> int:
    """About 4 characters per token. Counts UTF-16 units, like JavaScript's string length."""
    return -(-len(s.encode("utf-16-le", "surrogatepass")) // 8)   # 2 bytes per UTF-16 unit, 4 units per token


def signature(l: str) -> str:
    """The same error in different files has the same signature: locations and numbers removed."""
    return re.sub(r"\s+", " ", re.sub(r"\b\d+\b", "#", LOC.sub("<file>", l), flags=A)).strip()


def trim_log(text: str, context: int = 3, max_lines: int = 200) -> dict:
    lines = re.split(r"\r?\n", ANSI.sub("", text))
    keep = set()
    groups = {}                                 # signature -> {line, count, files}
    occ = {}                                    # per line: which copy of its error this is
    for i, l in enumerate(lines):
        if SUMMARY.search(l) or not ERR.search(l):
            continue
        g = groups.setdefault(signature(l), {"line": l.strip(), "count": 0, "files": set()})
        occ[i] = g["count"]
        g["count"] += 1
        g["files"].update(re.sub(r"[:(].*$", "", f.group(0)) for f in LOC.finditer(l))
    hidden = lambda i: occ.get(i, -1) >= KEEP_EACH   # a repeat beyond the copies we show
    for i, l in enumerate(lines):
        if SUMMARY.search(l):
            keep.add(i)
            continue
        if i not in occ or hidden(i):
            continue
        keep.update(j for j in range(max(0, i - context), min(len(lines) - 1, i + context) + 1) if not hidden(j))
    if not keep:                                # no errors: keep the head and the tail
        keep.update(range(min(20, len(lines))))
        keep.update(range(max(0, len(lines) - 40), len(lines)))
    out = []
    repeated = sorted((g for g in groups.values() if g["count"] > KEEP_EACH), key=lambda g: -g["count"])
    if repeated:
        out.append(f"Repeated errors (first {KEEP_EACH} of each shown below):")
        for g in repeated[:15]:
            m = CODE_ID.search(g["line"])
            code = m.group(1) if m else None
            msg, prev_msg = LOC.sub("", g["line"]), None
            while msg != prev_msg:
                prev_msg, msg = msg, LEAD.sub("", msg, count=1)
            msg = msg.strip()[:140]
            files = f"  ({len(g['files'])} files)" if len(g["files"]) > 1 else ""
            out.append(f"  {g['count']}× {code + ' ' if code and code not in msg else ''}{msg}{files}")
        out.append("")
    last, prev, repeat, frames, body = -2, None, 0, 0, 0
    for i in sorted(keep):
        l = lines[i].rstrip()
        gap = i > last + 1 and body
        last = i
        if not l.strip() or PROGRESS.search(l):
            continue
        if NOISE_FRAME.search(l):
            frames += 1
            continue
        if l == prev:
            repeat += 1
            continue
        if repeat:
            out.append(f"  ... (same line {repeat} more times)"); repeat = 0
        if frames:
            out.append(f"  ... ({frames} library stack frames hidden)"); frames = 0
        if gap:
            out.append("  ...")
        out.append(l); prev = l; body += 1
    if repeat:
        out.append(f"  ... (same line {repeat} more times)")
    if frames:
        out.append(f"  ... ({frames} library stack frames hidden)")
    if len(out) > max_lines:
        h = max_lines // 2
        out = out[:h] + [f"  ... ({len(out) - max_lines} lines hidden)"] + out[-h:]
    result = "\n".join(out)
    if estimate_tokens(result) >= estimate_tokens(text):   # never make it bigger
        result = text
    return {"text": result, "before": estimate_tokens(text), "after": estimate_tokens(result)}
