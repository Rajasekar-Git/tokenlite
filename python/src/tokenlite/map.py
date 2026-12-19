"""A one-page map of the project: each file with its classes, functions and Angular pieces.
Lets an AI find where things are without opening every file. Pattern-based, no model."""
import re

from .files import list_files, read_text
from .trim import estimate_tokens

A = re.A
TS = re.compile(r"\.(ts|tsx|js|jsx|mjs|cjs)$", re.I)
PY = re.compile(r"\.py$", re.I)
COMPONENT = re.compile(r"@Component\s*\(\s*\{[^}]*?selector:\s*['\"`]([^'\"`]+)", re.S | A)
EXPORT = re.compile(r"^export\s+(?:default\s+)?(?:abstract\s+)?(?:declare\s+)?(class|interface|type|enum|function\*?|const|let|async\s+function)\s+([A-Za-z_$][\w$]*)", re.M | A)
METHOD = re.compile(r"^\s{2,4}(?:public\s+|async\s+|static\s+)*(?!constructor|if|for|while|switch|return|private|protected)"
                    r"([a-zA-Z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{;]+)?\{", re.M | A)
TEST_FILE = re.compile(r"\.(spec|test)\.[cm]?[jt]sx?$|(^|/)(test_[^/]+|[^/]+_test|conftest)\.py$|\.d\.ts$"
                       r"|(^|/)(eslint|playwright|vitest|jest|karma|vite|webpack)\.config\.[cm]?[jt]s$")


def ts_symbols(src):
    out = []
    kind = COMPONENT.search(src)
    is_service, is_pipe, is_directive = (re.search(p, src) for p in (r"@Injectable\s*\(", r"@Pipe\s*\(", r"@Directive\s*\("))
    for m in EXPORT.finditer(src):
        k = re.sub(r"\s+function", " fn", m[1], count=1, flags=A).replace("function", "fn", 1)
        label = f"{'' if k == 'class' else k + ' '}{m[2]}"
        if m[1] == "class":
            tag = (f"component <{kind[1]}> " if kind else "service " if is_service else "pipe " if is_pipe
                   else "directive " if is_directive else "class ")
            methods = list(dict.fromkeys(x[1] for x in METHOD.finditer(src[m.start():m.start() + 20000])))[:12]
            label = f"{tag}{m[2]}{'{' + ','.join(methods) + '}' if methods else ''}"
        out.append(label.strip())
    return out


def py_symbols(src):
    out, cls = [], None
    for line in src.split("\n"):
        m = re.match(r"class\s+(\w+)", line, A)
        if m:
            cls = {"name": m[1], "methods": []}
            if not m[1].startswith("_"):
                out.append(cls)
            continue
        m = re.match(r"(?:async\s+)?def\s+(\w+)", line, A)
        if m:
            cls = None
            if not m[1].startswith("_"):
                out.append(f"def {m[1]}")
            continue
        m = cls and re.match(r"\s{4}(?:async\s+)?def\s+(\w+)", line, A)
        if m and (not m[1].startswith("_") or m[1] == "__init__"):
            cls["methods"].append(m[1])
        if re.match(r"\S", line, A) and not re.match(r"(class|def|async|@|#)", line):
            cls = None
    return [s if isinstance(s, str) else f"class {s['name']}" + ("{" + ",".join(s["methods"][:12]) + "}" if s["methods"] else "")
            for s in out]


def _render(entries):
    out, d = [], None
    for e in entries:
        if e["dir"] != d:
            out.append(e["dir"] or "./"); d = e["dir"]
        out.append("  " + e["line"])
    return "\n".join(out)


def build_map(targets=(".",), max_tokens=2000, root=None):
    """Groups files under their folder so long paths are written once:
      services/core/query/handlers/
        base.py: class BaseFilterHandler{predicate}"""
    targets = list(targets)
    files = [f for f in list_files(targets, root) if (TS.search(f) or PY.search(f)) and not TEST_FILE.search(f)]
    entries, raw_tokens, empty = [], 0, 0
    for f in files:
        src = read_text(f, root)
        if src is None:
            continue
        raw_tokens += estimate_tokens(src)
        syms = ts_symbols(src) if TS.search(f) else py_symbols(src)
        if not syms:                              # __init__.py, re-export barrels, configs: nothing to find there
            empty += 1
            continue
        i = f.rfind("/")
        entries.append({"dir": f[:i + 1], "line": f"{f[i + 1:]}: {'; '.join(syms)}"})
    shown, text = len(entries), _render(entries)
    while estimate_tokens(text) > max_tokens and shown:
        shown -= 1
        text = _render(entries[:shown])
    notes = []
    if shown < len(entries):
        rest, dirs = entries[shown:], {}
        depth = max(2, len([p for p in (targets[0] if targets else "").split("/") if p]) + 1)
        for e in rest:
            d = "/".join(e["dir"].split("/")[:depth])
            dirs[d] = dirs.get(d, 0) + 1
        tips = [f"tokenlite map {d} ({n})" for d, n in sorted(dirs.items(), key=lambda x: -x[1])[:4]]
        notes.append(f"... {len(rest)} more files over the {max_tokens}-token limit. Narrow it: {', '.join(tips)}; or raise --max")
    if empty:
        notes.append(f"({empty} file{'' if empty == 1 else 's'} with nothing to list, like __init__.py, not shown)")
    if notes:
        text += "\n" + "\n".join(notes)
    return {"text": text, "files": len(files), "before": raw_tokens, "after": estimate_tokens(text)}
