"""Short `npm audit --json` report for an AI: one line per vulnerable package, split into safe fixes (no breaking
change), fixes that need a major upgrade (may break the app: test before and after) and no fix yet.
Reads the JSON that npm itself printed; tokenlite does no network access. Same output as node/src/audit.js."""
import json
import re

from .compat import js_str, locale_key, truthy
from .trim import estimate_tokens

RANK = {"critical": 0, "high": 1, "moderate": 2, "low": 3, "info": 4}


def rank(sev):
    return RANK.get(sev, 9) if isinstance(sev, str) else 9


def pstr(d, k):
    """String(d.k), where a missing key is "undefined" as in JavaScript."""
    return js_str(d[k]) if isinstance(d, dict) and k in d else "undefined"


def compact_audit(raw):
    try:
        j = json.loads(raw)
    except ValueError:
        raise ValueError("Not JSON. Use:  npm audit --json | tokenlite audit") from None
    j = j if isinstance(j, dict) else {}
    vulns = j.get("vulnerabilities")
    if not isinstance(vulns, (dict, list)):
        e = j.get("error")
        if truthy(e):
            e = e if isinstance(e, dict) else {}
            s = e.get("summary") if truthy(e.get("summary")) else e.get("code") if truthy(e.get("code")) else "unknown error"
            raise ValueError("npm audit failed: " + js_str(s))
        raise ValueError('No "vulnerabilities" in this JSON. Use npm 7 or newer:  npm audit --json | tokenlite audit')
    groups = {"safe": [], "major": [], "none": []}
    for v in (vulns.values() if isinstance(vulns, dict) else vulns):
        via = v.get("via") or []
        adv = [x for x in via if isinstance(x, (dict, list))]
        through = [x for x in via if isinstance(x, str)]
        lead = re.compile("^" + re.escape(pstr(v, "name")) + r"\s*(has|is|vulnerable to|:)?\s*", re.I)
        titles = list(dict.fromkeys(
            lead.sub("", js_str(a.get("title")) if isinstance(a, dict) and truthy(a.get("title")) else "", count=1) for a in adv))
        what = (titles[0][:90] + (f" (+{len(titles) - 1} more)" if len(titles) > 1 else "")) if adv \
            else f"through {', '.join(through[:3])}"
        where = "direct" if truthy(v.get("isDirect")) else "indirect"
        f = v.get("fixAvailable")
        rng = js_str(v["range"]) if truthy(v.get("range")) else ""
        line = {"sev": v.get("severity"), "text": f"{pstr(v, 'severity').ljust(8)} {pstr(v, 'name')} {rng}  {what}  [{where}]"}
        major = isinstance(f, dict) and truthy(f.get("isSemVerMajor"))
        if f is True or (truthy(f) and not major):
            groups["safe"].append(line)
        elif truthy(f) and major:
            groups["major"].append({**line, "fix": f"{pstr(f, 'name')}@{pstr(f, 'version')}", "name": pstr(v, "name")})
        else:
            groups["none"].append(line)
    m = j.get("metadata")
    m = m.get("vulnerabilities") if isinstance(m, dict) else None
    m = m if isinstance(m, dict) else {}
    counts = ", ".join(f"{js_str(m[k])} {k}" for k in RANK if truthy(m.get(k)))
    total = m["total"] if m.get("total") is not None else len(vulns)
    one = total == 1 and not isinstance(total, bool)
    out = [f"npm audit: {js_str(total)} vulnerable package{'' if one else 's'}{f' ({counts})' if counts else ''}"]

    def sect(title, rows):
        if not rows:
            return
        rows.sort(key=lambda r: (rank(r["sev"]), locale_key(r["text"])))
        out.extend(["", title, *("  " + r["text"] for r in rows)])

    sect("Safe to fix, no breaking change:  npm audit fix  (then run the unit tests, e2e tests and build)", groups["safe"])
    if groups["major"]:
        by = {}
        for r in groups["major"]:
            by.setdefault(r["fix"], []).append(r)
        out += ["", "Needs a MAJOR upgrade, may break the UI or services. One at a time: read its migration guide, then run the unit tests, e2e tests and build. Never npm audit fix --force"]
        for fix, rows in sorted(by.items(), key=lambda x: (min(rank(r["sev"]) for r in x[1]), -len(x[1]))):
            rows.sort(key=lambda r: rank(r["sev"]))
            worst = [r for r in rows if rank(r["sev"]) <= 1]
            incl = ""
            if worst:
                incl = ", incl. " + ", ".join(f"{js_str(r['sev'])} {r['name']}" for r in worst[:4]) + (f" +{len(worst) - 4}" if len(worst) > 4 else "")
            out.append(f"  upgrade {fix} fixes {len(rows)} package{'' if len(rows) == 1 else 's'}{incl}")
    sect('No fix released yet: check for a newer parent package, an "overrides" entry, or a replacement', groups["none"])
    if not truthy(total):
        out += ["", "Nothing to fix."]
    text = "\n".join(out)
    return {"text": text, "before": estimate_tokens(raw), "after": estimate_tokens(text),
            "safe": len(groups["safe"]), "major": len(groups["major"]), "none": len(groups["none"])}
