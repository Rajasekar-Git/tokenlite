"""`tokenlite setup`: one command per project. Detects the stack and its real test/build/lint/audit commands, detects
which AI tools the project uses, and writes tokenlite's rules for each of them inside marked sections; Claude Code
also gets the PreToolUse hook. `--undo` removes exactly what setup added, using .tokenlite/setup.json.
Same behaviour and output as node/src/setup.js."""
import copy
import json
import os
import posixpath
import re

from .compat import truthy
from .init import RULES, _claude_settings, _read, _upsert_block, dumps, hook_entry, markers, remove_hook

MANIFEST = ".tokenlite/setup.json"


def _p(root, f):
    return os.path.join(root, *f.split("/"))


def _exists(root, f):
    return os.path.exists(_p(root, f))


def _is_dir(root, f):
    return os.path.isdir(_p(root, f))


def _text(root, f):
    t = _read(_p(root, f)) if not _is_dir(root, f) else None
    return t if t is not None else ""


def _obj(x):
    return x if isinstance(x, dict) else None


def _json(root, f):
    try:
        return json.loads(_text(root, f))
    except ValueError:
        return None


# ---------- the project: stack and exact commands ----------

def detect_project(root):
    stack, cmds = [], {"test": [], "build": [], "lint": [], "audit": []}

    def add(k, c):
        if c not in cmds[k]:
            cmds[k].append(c)

    pkg = _obj(_json(root, "package.json"))
    if pkg is not None:
        deps = {**(_obj(pkg.get("dependencies")) or {}), **(_obj(pkg.get("devDependencies")) or {})}
        stack.append("Node.js")
        if _exists(root, "tsconfig.json") or truthy(deps.get("typescript")):
            stack.append("TypeScript")
        if _exists(root, "angular.json") or truthy(deps.get("@angular/core")):
            stack.append("Angular")
        if truthy(deps.get("react")):
            stack.append("React")
        if truthy(deps.get("vue")):
            stack.append("Vue")
        pm = ("pnpm" if _exists(root, "pnpm-lock.yaml") else "yarn" if _exists(root, "yarn.lock")
              else "bun" if _exists(root, "bun.lockb") or _exists(root, "bun.lock") else "npm")
        scripts = _obj(pkg.get("scripts")) or {}
        for name, kind in {"test": "test", "e2e": "test", "build": "build", "lint": "lint", "typecheck": "lint"}.items():
            body = scripts.get(name)
            if not isinstance(body, str) or "no test specified" in body:
                continue
            c = (f"{pm} test" if name == "test" else f"npm run {name}" if pm == "npm" else f"yarn {name}" if pm == "yarn"
                 else f"{pm} run {name}")
            if re.search(r"\bng (test|t)\b", body, re.A) and not re.search(r"--watch|--no-watch", body):
                c += " -- --watch=false" if pm in ("npm", "bun") else " --watch=false"
            add(kind, c)
        if _exists(root, "angular.json"):
            if not cmds["test"]:
                add("test", "npx ng test --watch=false")
            if not cmds["build"]:
                add("build", "npx ng build")
        if pm in ("npm", "pnpm"):
            add("audit", f"{pm} audit")
    elif _exists(root, "angular.json"):
        stack.append("Angular")
    try:
        listing = os.listdir(root)
    except OSError:
        listing = []
    py_files = ["pyproject.toml", "setup.cfg", "setup.py", "tox.ini", "pytest.ini", "Pipfile"] + sorted(
        f for f in listing if re.match(r"^requirements.*\.txt$", f))
    if any(_exists(root, f) for f in py_files):
        text = "\n".join(_text(root, f) for f in py_files).lower()
        stack.append("Python")
        for w, n in (("django", "Django"), ("fastapi", "FastAPI"), ("flask", "Flask")):
            if w in text:
                stack.append(n)
        pre = "uv run " if _exists(root, "uv.lock") else "poetry run " if _exists(root, "poetry.lock") else ""
        if "pytest" in text or _exists(root, "conftest.py"):
            add("test", f"{pre}python -m pytest")
        elif _is_dir(root, "tests"):
            add("test", f"{pre}python -m unittest discover -s tests")
        if "ruff" in text or _exists(root, "ruff.toml"):
            add("lint", f"{pre}ruff check .")
        if "flake8" in text or _exists(root, ".flake8"):
            add("lint", f"{pre}flake8")
        if "mypy" in text:
            add("lint", f"{pre}mypy .")
        if "pip-audit" in text:
            add("audit", f"{pre}pip-audit")
    if _exists(root, "go.mod"):
        stack.append("Go"); add("test", "go test ./..."); add("build", "go build ./..."); add("lint", "go vet ./...")
    if _exists(root, "Cargo.toml"):
        stack.append("Rust"); add("test", "cargo test"); add("build", "cargo build"); add("lint", "cargo clippy")
    if _exists(root, "pom.xml"):
        m = "./mvnw" if _exists(root, "mvnw") else "mvn"
        stack.append("Java (Maven)"); add("test", f"{m} test"); add("build", f"{m} package")
    if _exists(root, "build.gradle") or _exists(root, "build.gradle.kts"):
        g = "./gradlew" if _exists(root, "gradlew") else "gradle"
        stack.append("Java/Kotlin (Gradle)"); add("test", f"{g} test"); add("build", f"{g} build")
    make = _text(root, "Makefile")
    for t, kind in (("test", "test"), ("build", "build"), ("lint", "lint"), ("check", "lint"), ("audit", "audit")):
        if re.search(rf"^{t}\s*:", make, re.M):
            add(kind, f"make {t}")
    return {"stack": stack, "commands": cmds}


# ---------- AI tools ----------

TOOLS = [
    ("claude", "Claude Code", lambda r: _is_dir(r, ".claude") or _exists(r, "CLAUDE.md")),
    ("cursor", "Cursor", lambda r: _is_dir(r, ".cursor") or _exists(r, ".cursorrules")),
    ("copilot", "GitHub Copilot", lambda r: _exists(r, ".github/copilot-instructions.md") or _is_dir(r, ".github/instructions")),
    ("codex", "OpenAI Codex", lambda r: _is_dir(r, ".codex") or _exists(r, "AGENTS.md")),
    ("gemini", "Gemini CLI", lambda r: _is_dir(r, ".gemini") or _exists(r, "GEMINI.md")),
    ("aider", "Aider", lambda r: _exists(r, ".aider.conf.yml") or _exists(r, "CONVENTIONS.md") or _exists(r, ".aider.chat.history.md")),
    ("windsurf", "Windsurf", lambda r: _is_dir(r, ".windsurf") or _exists(r, ".windsurfrules") or _is_dir(r, ".devin")),
    ("continue", "Continue", lambda r: _is_dir(r, ".continue")),
]
NAMES = {i: n for i, n, _ in TOOLS}


def _load_manifest(root):
    m = _obj(_json(root, MANIFEST))
    if m and _obj(m.get("files")) is not None and isinstance(m.get("deny"), list) and isinstance(m.get("dirs"), list):
        return m
    return None


def detect_tools(root):
    """AGENTS.md that setup itself created (no tool found the first time) must not make the next run think Codex is used."""
    man = _load_manifest(root)
    rec = _obj(man["files"].get("AGENTS.md")) if man else None
    ours = bool(rec and rec.get("created"))
    return [i for i, _, found in TOOLS if (_is_dir(root, ".codex") if i == "codex" and ours else found(root))]


MDC_HEAD = "---\ndescription: Saving tokens with tokenlite (test, build, lint and review commands)\nalwaysApply: true\n---\n"
CONTINUE_HEAD = "---\nname: tokenlite\nalwaysApply: true\n---\n"


def extra_rules(commands, via=""):
    t = "npx tokenlite" if via == "npx" else "tokenlite"
    lines = ["## Commands for this project (tokenlite setup)",
             f"- Run tests, builds, lint and audits as `{t} run -- <command>`: it prints only the errors that matter and keeps the exit code."]
    for k in ("test", "build", "lint", "audit"):
        if commands[k]:
            lines.append(f"  - {k}: " + ", ".join(f"`{t} run -- {c}`" for c in commands[k]))
    if not any(commands.values()):
        lines.append("  - No test, build or lint commands were found; use it for any of them.")
    lines.append(f"- Before reading many files, run `{t} map` (or `{t} map <folder>`). For a task, `{t} pack <paths> --focus-from=task.md` bundles only the code it needs.")
    lines.append(f"- For reviews and commit messages, use `{t} diff` (`--all` for unstaged changes) instead of the raw git diff.")
    return "\n".join(lines)


# ---------- plan, apply, undo ----------

def _rel(root, f):
    return os.path.relpath(f, root).replace(os.sep, "/")


def _block_of(text, comment):
    if text is None:
        return None
    o, c = markers(comment)
    m = re.search(re.escape(o) + r"\n([\s\S]*?)\n" + re.escape(c), text)
    return m.group(1) if m else None


def plan_setup(root, via=""):
    """What setup will write, as steps {file, old, next, note}, plus the manifest that undo needs."""
    proj, found = detect_project(root), detect_tools(root)
    body = f"{RULES}\n\n{extra_rules(proj['commands'], via)}"
    steps = []
    prev = _load_manifest(root) or {"tool": "tokenlite", "version": 1, "files": {}, "deny": [], "hook": False, "dirs": []}
    man = copy.deepcopy(prev)

    def md(f, note, head="", comment="html", text=body):
        st = _upsert_block(_p(root, f), text, comment, prefix=head)
        st["note"] = note
        if st["changed"] and f not in man["files"]:
            had = _block_of(st["old"], comment)
            man["files"][f] = {"created": st["old"] is None, "block": had,
                               "tail": re.search(r"\s*\Z", st["old"]).group(0) if st["old"] is not None and had is None else None,
                               "head": head}
            d = posixpath.dirname(f)
            while d not in ("", ".") and not _is_dir(root, d):
                if d not in man["dirs"]:
                    man["dirs"].append(d)
                d = posixpath.dirname(d)
        steps.append(st)

    if "claude" in found:
        md("CLAUDE.md", "tokenlite section")
        f = ".claude/settings.json"
        st = _claude_settings(_p(root, f), hook=hook_entry(via))
        st["note"] = st.get("note") or f'PreToolUse hook "{hook_entry(via)["command"]}", Read deny rules'
        if st["changed"]:
            if f not in man["files"]:
                man["files"][f] = {"created": st["old"] is None, "settings": True, "before": st["old"]}
            man["files"][f]["after"] = st["next"]
            if st["old"] is None and not _is_dir(root, ".claude") and ".claude" not in man["dirs"]:
                man["dirs"].append(".claude")
            for d in st["deny_added"]:
                if d not in man["deny"]:
                    man["deny"].append(d)
            if st["hook_added"]:
                man["hook"] = True
        steps.append(st)
    if "cursor" in found:
        md(".cursor/rules/tokenlite.mdc", "Cursor project rule, always applied", MDC_HEAD)
    if "copilot" in found:
        md(".github/copilot-instructions.md", "tokenlite section")
    if "codex" in found or "windsurf" in found or not found or prev["files"].get("AGENTS.md"):
        md("AGENTS.md", "tokenlite section" if found else "tokenlite section; no AI tool found, AGENTS.md is read by most of them")
    if "gemini" in found:
        md("GEMINI.md", "tokenlite section")
    if "aider" in found:
        md("CONVENTIONS.md", "tokenlite section")
        conf = _text(root, ".aider.conf.yml")
        if re.search(r"^read\s*:", conf, re.M) and _block_of(conf, "#") is None:
            steps.append({"file": _p(root, ".aider.conf.yml"), "old": conf, "next": conf, "changed": False,
                          "note": "has its own read: list; add CONVENTIONS.md to it yourself"})
        else:
            md(".aider.conf.yml", "read: CONVENTIONS.md", "", "#", "read: CONVENTIONS.md")
    if "continue" in found:
        md(".continue/rules/tokenlite.md", "Continue rule, always applied", CONTINUE_HEAD)
    man_text = dumps(man)
    mfile = _p(root, MANIFEST)
    mold = _read(mfile)
    if any(s["changed"] for s in steps) or (mold is not None and mold != man_text):
        steps.append({"file": mfile, "old": mold, "next": man_text, "changed": mold != man_text, "note": "what setup added, for --undo"})
    return {"project": proj, "tools": found, "steps": steps}


def _remove_block(text, comment, rec):
    """Removes the marked block. If setup appended it, the file's original ending comes back too."""
    o, c = markers(comment)
    rx = re.compile(re.escape(o) + r"[\s\S]*?" + re.escape(c) + r"\n?")
    m = rx.search(text)
    if not m:
        return text
    if rec and rec.get("block") is not None:
        block = f"{o}\n{rec['block']}\n{c}"
        return re.sub(re.escape(o) + r"[\s\S]*?" + re.escape(c), lambda _: block, text, count=1)
    before, after = text[:m.start()], text[m.end():]
    if not after.strip() and rec and rec.get("tail") is not None:
        return re.sub(r"\s*\Z", "", before, count=1) + rec["tail"]
    if not after.strip():
        return re.sub(r"\s*\Z", "\n" if before.strip() else "", before, count=1)
    return before + after


def plan_undo(root):
    man, steps = _load_manifest(root), []
    files = list(man["files"]) if man else ["CLAUDE.md", ".claude/settings.json", "AGENTS.md", "GEMINI.md", "CONVENTIONS.md", ".aider.conf.yml",
                                             ".github/copilot-instructions.md", ".cursor/rules/tokenlite.mdc", ".continue/rules/tokenlite.md"]
    for f in files:
        file = _p(root, f)
        old = _read(file)
        rec = _obj(man["files"][f]) if man else None
        if old is None:
            continue
        if f == ".claude/settings.json" and rec and rec.get("after") == old:     # untouched since setup: put the original back
            steps.append({"file": file, "old": old, "next": None if rec.get("created") else rec.get("before"), "changed": True,
                          "note": "created by setup" if rec.get("created") else "restore the version before setup"})
            continue
        if f == ".claude/settings.json":
            try:
                j = json.loads(old)
            except ValueError:
                steps.append({"file": file, "old": old, "next": old, "changed": False, "note": "not valid JSON, left alone"})
                continue
            if not isinstance(j, dict):
                continue
            hook = (man is None or truthy(man.get("hook"))) and remove_hook(j)
            deny = man["deny"] if man else []
            n = 0
            perms = j.get("permissions")
            if isinstance(perms, dict) and isinstance(perms.get("deny"), list) and deny:
                before = len(perms["deny"])
                perms["deny"] = [d for d in perms["deny"] if d not in deny]
                n = before - len(perms["deny"])
                if not perms["deny"]:
                    del perms["deny"]
                if not perms:
                    del j["permissions"]
            nxt = None if rec and rec.get("created") and not j else dumps(j)
            note = ", ".join(x for x in ["remove hook" if hook else "", f"remove {n} deny rules" if n else ""] if x) or "nothing of ours"
            if nxt is not None and not hook and not n:
                nxt = old
        else:
            comment = "#" if f == ".aider.conf.yml" else "html"
            nxt = _remove_block(old, comment, rec)
            note = "remove tokenlite section"
            head = rec["head"] if rec and rec.get("head") is not None else (
                MDC_HEAD if f.endswith("tokenlite.mdc") else CONTINUE_HEAD if f.endswith("tokenlite.md") else "")
            if (rec.get("created") if rec else head != "") and (not nxt.strip() or nxt.strip() == head.strip()):
                nxt, note = None, "created by setup"
        steps.append({"file": file, "old": old, "next": nxt, "changed": nxt != old, "note": note})
    if man:
        steps.append({"file": _p(root, MANIFEST), "old": _text(root, MANIFEST), "next": None, "changed": True, "note": "setup record"})
    return {"steps": steps, "dirs": (man["dirs"] + [".tokenlite"]) if man else []}


def apply_steps(root, steps, dirs=()):
    for s in steps:
        if not s["changed"]:
            continue
        if s["next"] is None:
            try:
                os.remove(s["file"])
            except FileNotFoundError:
                pass
            continue
        os.makedirs(os.path.dirname(s["file"]), exist_ok=True)
        with open(s["file"], "w", encoding="utf-8", newline="") as fh:
            fh.write(s["next"])
    for d in sorted(dirs, key=lambda x: -len(x)):            # deepest first; only if now empty
        try:
            os.rmdir(_p(root, d))
        except OSError:
            pass


def _action(s):
    return "delete" if s["next"] is None else "create" if s["old"] is None else "update"


def step_lines(root, steps):
    out = []
    for s in steps:
        if s["changed"]:
            out.append(f"  {_action(s)}  {_rel(root, s['file'])}  ({s['note']})")
        elif s.get("note") and re.search(r"left alone|yourself|not added", s["note"]):
            out.append(f"  skip    {_rel(root, s['file'])}  ({s['note']})")
    return out


def setup_report(root, plan):
    project, tools, steps = plan["project"], plan["tools"], plan["steps"]
    out = [f"Project: {', '.join(project['stack']) or 'no known stack found'}"]
    out.append("Commands found:" if any(project["commands"].values()) else "Commands found: none")
    for k in ("test", "build", "lint", "audit"):
        if project["commands"][k]:
            out.append(f"  {k.ljust(6)}{', '.join(project['commands'][k])}")
    out.append(f"AI tools found: {', '.join(NAMES[t] for t in tools) or 'none (writing AGENTS.md, which most AI tools read)'}")
    missing = [n for i, n, _ in TOOLS if i not in tools]
    if missing:
        out.append(f"Not found here, nothing written for them: {', '.join(missing)}")
    out += ["", "Plan:"]
    lines = step_lines(root, steps)
    out += lines
    if not any(s["changed"] for s in steps):
        out.append("  nothing to change: already set up")
    out.append("")
    if "claude" in tools:
        out.append("Claude Code: enforced by a hook. Noisy test, build and lint commands are rewritten to `tokenlite run -- ...`; your permission rules and prompts still apply.")
    soft = [NAMES[t] for t in tools if t != "claude"]
    if not tools:
        soft.append("AGENTS.md readers")
    if soft:
        out.append(f"{', '.join(soft)}: instructions only. The model is asked to follow them; nothing enforces it.")
    return "\n".join(out)
