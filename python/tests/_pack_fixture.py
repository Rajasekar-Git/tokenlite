"""pack exactly as it was before --focus (0.3.1), to prove the output without --focus did not change."""
import math

import _src  # noqa: F401
from tokenlite.files import CODE, list_files, read_text
from tokenlite.map import build_map
from tokenlite.pack import js_round, slim
from tokenlite.trim import estimate_tokens


def OLD_PACK(targets, budget, root):
    files = [f for f in list_files(targets or ["."], root) if CODE.search(f)]
    parts, skipped, used, before = [], [], 0, 0
    for f in files:
        src = read_text(f, root)
        if src is None:
            continue
        before += estimate_tokens(src)
        body = slim(src, f)
        t = estimate_tokens(body) + 10
        if used + t > budget:
            if not parts and not skipped:
                room = max(200, budget - 60) * 4
                parts.append(f"=== {f} (first {js_round(room / 4)} of ~{t} tokens; raise --budget for all of it) ===\n{body[:int(room)]}")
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
