"""One-time project setup: tells AI tools what to skip and to answer briefly. Safe to run again: it only
replaces its own marked block and never removes anything else."""
import json
import os
import re

IGNORE = ["node_modules/", "dist/", "build/", "out/", ".angular/", "coverage/", "__pycache__/", ".venv/", "venv/",
          "*.min.js", "*.min.css", "*.map", "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock", "uv.lock", "*.log"]

RULES = """## Saving tokens (tokenlite)
- Answer with the smallest change: show diffs or the edited lines only. Never reprint unchanged code or whole files.
- Keep explanations short unless asked for detail.
- To find where things are, run `npx tokenlite map` (or `npx tokenlite map src/app/feature`) before opening many files.
- Pipe long build or test output through `npx tokenlite trim`, for example `npm test 2>&1 | npx tokenlite trim`.
- For review or commit messages, use `npx tokenlite diff` instead of the raw git diff.
- Do not read node_modules, dist, build, coverage, lockfiles or minified files.
- Fixing npm audit or Sonar issues: start from `npm audit --json | npx tokenlite audit` or `npx tokenlite sonar issues.json`.
  Make the smallest change that keeps behaviour, UI and APIs the same. Never run `npm audit fix --force`; do major
  upgrades one package at a time. After each fix run the unit tests, lint, build and the e2e tests; stop if anything fails.
- A change is done only when the unit tests and the e2e tests (Playwright, Cypress or the project's own) pass.
- Follow the project's lint rules and style, and the framework's official best practices (Angular style guide, PEP 8, OWASP for security). Do not use deprecated APIs.
- Before adding or upgrading a package, check its latest stable version, changelog and deprecation notices; prefer maintained, widely used packages and keep versions pinned in the lockfile."""

START, END = "tokenlite:start", "tokenlite:end"


def _read(file):
    if not os.path.exists(file):
        return None
    with open(file, encoding="utf-8", errors="replace", newline="") as fh:   # newline="": keep \r\n as it is
        return fh.read()


def markers(comment):
    return (f"# {START}", f"# {END}") if comment == "#" else (f"<!-- {START} -->", f"<!-- {END} -->")


def _upsert_block(file, body, comment, prefix=""):
    open_, close = markers(comment)
    block = f"{open_}\n{body}\n{close}"
    old = _read(file)
    if old is None:
        nxt = prefix + block + "\n"
    elif open_ in old and close in old:
        nxt = re.sub(re.escape(open_) + r"[\s\S]*?" + re.escape(close), lambda _: block, old, count=1)
    else:
        nxt = re.sub(r"\s*\Z", "\n\n", old, count=1) + block + "\n"
    return {"file": file, "old": old, "next": nxt, "changed": nxt != old}


DENY = [f"Read(./{p})" for p in ["node_modules/**", "dist/**", "build/**", "coverage/**", ".angular/**", "**/package-lock.json",
                                  "**/yarn.lock", "**/*.min.js", "**/*.map"]]
HOOK_CMD = re.compile(r"^(npx --no )?tokenlite hook\b")


def hook_entry(via=""):
    return {"type": "command", "command": "npx --no tokenlite hook --via=npx" if via == "npx" else "tokenlite hook",
            "timeout": 10, "onFailure": "continue"}


def is_our_hook(h):
    return isinstance(h, dict) and isinstance(h.get("command"), str) and bool(HOOK_CMD.match(h["command"]))


def merge_hook(data, entry):
    """Adds (or updates in place) the PreToolUse hook for Bash. Returns (added, note) and changes data.
    Settings it does not understand are left alone: never overwrite a user's own hooks."""
    if "hooks" in data and not isinstance(data["hooks"], dict):
        return False, "hooks is not an object, hook not added"
    if "hooks" not in data:
        data["hooks"] = {}
    hooks = data["hooks"]
    if "PreToolUse" in hooks and not isinstance(hooks["PreToolUse"], list):
        return False, "hooks.PreToolUse is not a list, hook not added"
    if "PreToolUse" not in hooks:
        hooks["PreToolUse"] = []
    for g in hooks["PreToolUse"]:
        lst = g["hooks"] if isinstance(g, dict) and isinstance(g.get("hooks"), list) else []
        for i, h in enumerate(lst):
            if is_our_hook(h):
                lst[i] = {**h, **entry}
                return False, None
    hooks["PreToolUse"].append({"matcher": "Bash", "hooks": [entry]})
    return True, None


def remove_hook(data):
    """Removes only tokenlite's hook handlers, then any group, list or object that became empty because of that."""
    hooks = data.get("hooks") if isinstance(data, dict) else None
    pre = hooks.get("PreToolUse") if isinstance(hooks, dict) else None
    if not isinstance(pre, list):
        return False
    removed, keep = False, []
    for g in pre:
        if not isinstance(g, dict) or not isinstance(g.get("hooks"), list) or not any(is_our_hook(h) for h in g["hooks"]):
            keep.append(g)
            continue
        g["hooks"] = [h for h in g["hooks"] if not is_our_hook(h)]
        removed = True
        if g["hooks"]:
            keep.append(g)
    hooks["PreToolUse"] = keep
    if not keep:
        del hooks["PreToolUse"]
    if not hooks:
        del data["hooks"]
    return removed


def dumps(data):
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def _claude_settings(file, hook=None, deny=True):
    old = _read(file)
    data = {}
    if old:
        try:
            data = json.loads(old)
        except ValueError:
            return {"file": file, "old": old, "next": old, "changed": False, "note": "not valid JSON, left alone"}
    if not isinstance(data, dict):
        return {"file": file, "old": old, "next": old, "changed": False, "note": "not a JSON object, left alone"}
    added = []
    if deny:
        if data.get("permissions") is None:
            data["permissions"] = {}
        perms = data["permissions"]
        have = dict.fromkeys(perms.get("deny") or [])
        for d in DENY:
            if d not in have:
                have[d] = None
                added.append(d)
        perms["deny"] = list(have)
    hook_added, note = False, None
    if hook:
        hook_added, note = merge_hook(data, hook)
    nxt = dumps(data)
    return {"file": file, "old": old, "next": nxt, "changed": nxt != old, "deny_added": added, "hook_added": hook_added, "note": note}


def plan(root=None, auto=False, via=""):
    p = lambda f: os.path.join(root or os.getcwd(), f)
    return [
        _upsert_block(p(".cursorignore"), "\n".join(IGNORE), "#"),
        _upsert_block(p(".aiderignore"), "\n".join(IGNORE), "#"),
        _claude_settings(p(os.path.join(".claude", "settings.json")), hook=hook_entry(via) if auto else None),
        _upsert_block(p("CLAUDE.md"), RULES, "html"),
        _upsert_block(p("AGENTS.md"), RULES, "html"),
        _upsert_block(p(os.path.join(".github", "copilot-instructions.md")), RULES, "html"),
    ]


def apply(steps):
    for s in steps:
        if not s["changed"]:
            continue
        os.makedirs(os.path.dirname(s["file"]), exist_ok=True)
        with open(s["file"], "w", encoding="utf-8", newline="") as fh:
            fh.write(s["next"])
