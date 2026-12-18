"""Shrinks build/test logs before they go to a paid AI: keeps errors and their context, drops noise.
Pure Python standard library, no model, no network. Same rules as the Node version."""
import re

ERR = re.compile(r"(error|exception|traceback|failed|failure|panic|fatal|assert|cannot |is undefined|not found|ERR!|\bFAIL\b|expected .+ to )"
                 r"|\b(E\d{3,4}|TS\d{4}|NG\d{4})\b", re.I)
NOISE_FRAME = re.compile(r"(node_modules|site-packages|dist-packages|<frozen |internal/|node:internal)")
PROGRESS = re.compile(r"^\s*(\d{1,3}%|[#=>\-.\s]{10,}|\[[#=\s>-]+\])\s*$")
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


def estimate_tokens(s: str) -> int:
    return -(-len(s) // 4)


def trim_log(text: str, context: int = 3, max_lines: int = 200) -> dict:
    lines = ANSI.sub("", text).splitlines()
    keep = set()
    for i, l in enumerate(lines):
        if ERR.search(l):
            keep.update(range(max(0, i - context), min(len(lines), i + context + 1)))
    if not keep:                                   # no errors: keep the head and the tail
        keep.update(range(min(20, len(lines))))
        keep.update(range(max(0, len(lines) - 40), len(lines)))
    out, last, prev, repeat, frames = [], -2, None, 0, 0
    for i in sorted(keep):
        l = lines[i].rstrip()
        gap = i > last + 1 and out
        last = i
        if not l.strip() or PROGRESS.match(l):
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
        out.append(l); prev = l
    if repeat:
        out.append(f"  ... (same line {repeat} more times)")
    if frames:
        out.append(f"  ... ({frames} library stack frames hidden)")
    if len(out) > max_lines:
        h = max_lines // 2
        out = out[:h] + [f"  ... ({len(out) - max_lines} lines hidden)"] + out[-h:]
    result = "\n".join(out)
    if estimate_tokens(result) >= estimate_tokens(text):  # never make it bigger
        result = text
    return {"text": result, "before": estimate_tokens(text), "after": estimate_tokens(result)}
