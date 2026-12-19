"""Short SonarQube / SonarCloud issue list for an AI: open issues grouped by rule, worst first, with file:line places.
Input: the JSON of the Sonar web API  api/issues/search  (you fetch it with your own token; tokenlite does no
network access). Several pages can be concatenated or given as several files. Same output as node/src/sonar.js."""
import json
import re

from .compat import js_str, slice_end, truthy, u16len
from .trim import estimate_tokens

RANK = {"BLOCKER": 0, "CRITICAL": 1, "HIGH": 1, "MAJOR": 2, "MEDIUM": 2, "MINOR": 3, "LOW": 3, "INFO": 4}
CLOSED = {"CLOSED", "RESOLVED"}


def rank(sev):
    return RANK.get(sev, 9) if isinstance(sev, str) else 9


def parse_all(raw):
    docs, depth, start, in_str, esc = [], 0, -1, False, False   # top-level JSON objects, one after another (pages)
    for i, c in enumerate(raw):
        if in_str:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
            continue
        if c == '"':
            in_str = True
        elif c == "{":
            if depth == 0:
                start = i
            depth += 1
        elif c == "}" and depth > 0:
            depth -= 1
            if depth == 0:
                try:
                    docs.append(json.loads(raw[start:i + 1]))
                except ValueError:
                    pass                                          # not JSON
    if not any(isinstance(d.get("issues"), list) for d in docs):
        raise ValueError("Not Sonar JSON. Save the output of  api/issues/search  and run:  tokenlite sonar issues.json")
    out = []
    for d in docs:
        issues = d.get("issues")
        if isinstance(issues, list):
            out += issues
        elif truthy(issues):
            out.append(issues)
    return out


def sev_of(i):
    imp = sorted((x.get("severity") for x in (i.get("impacts") or [])), key=rank)
    for s in (i.get("severity"), imp[0] if imp else None):
        if truthy(s):
            return js_str(s).upper()
    return "INFO"


def compact_sonar(raw, max_rules=30, max_places=6, min=None):
    issues = [i for i in parse_all(raw) if i.get("status") not in CLOSED and not truthy(i.get("resolution"))]
    if min:
        issues = [i for i in issues if rank(sev_of(i)) <= rank(min.upper())]
    if not issues:
        text = "Sonar: no open issues" + (f" at {min.upper()} or worse." if min else ".")
        return {"text": text, "before": estimate_tokens(raw), "after": estimate_tokens(text), "issues": 0}
    rules, files, count = {}, set(), {}
    for i in issues:
        sev = sev_of(i)
        count[sev] = count.get(sev, 0) + 1
        file = re.sub(r"^[^:]*:", "", js_str(i["component"]) if truthy(i.get("component")) else "", count=1)
        files.add(file)
        msg = js_str(i["message"]) if truthy(i.get("message")) else ""
        rule = i.get("rule")
        r = rules.get(rule) or {"rule": "undefined" if "rule" not in i else js_str(rule), "sev": sev,
                                "type": js_str(i["type"]) if truthy(i.get("type")) else "", "msg": msg, "places": []}
        if rank(sev) < rank(r["sev"]):
            r["sev"] = sev
        if msg and (not r["msg"] or u16len(msg) < u16len(r["msg"])):
            r["msg"] = msg                                        # the shortest message is usually the generic one
        r["places"].append(f"{file}:{js_str(i['line'])}" if truthy(i.get("line")) else file)
        rules[rule] = r
    ordered = sorted(rules.values(), key=lambda r: (rank(r["sev"]), -len(r["places"])))
    counts = ", ".join(f"{count[k]} {k}" for k in sorted(count, key=rank))
    n, nf, nr = len(issues), len(files), len(rules)
    out = [f"Sonar: {n} open issue{'' if n == 1 else 's'} ({counts}) in {nf} file{'' if nf == 1 else 's'}, {nr} rule{'' if nr == 1 else 's'}",
           "Fix with the smallest change that keeps behaviour the same; run the unit tests, e2e tests and build after each rule.", ""]
    for r in ordered[:slice_end(max_rules)]:
        out.append(f"{r['sev'].ljust(8)} {r['rule']}{' ' + r['type'] if r['type'] else ''} ({len(r['places'])}×): {r['msg'][:160]}")
        out.append("  " + ", ".join(r["places"][:max_places]) + (f", +{len(r['places']) - max_places} more" if len(r["places"]) > max_places else ""))
    if len(ordered) > max_rules:
        out += ["", f"... {js_str(len(ordered) - max_rules)} more rules. Show only the worst:  --min=critical"]
    text = "\n".join(out)
    return {"text": text, "before": estimate_tokens(raw), "after": estimate_tokens(text), "issues": n}
