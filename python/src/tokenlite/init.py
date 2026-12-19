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


def _upsert_block(file, body, comment):
    open_, close = (f"# {START}", f"# {END}") if comment == "#" else (f"<!-- {START} -->", f"<!-- {END} -->")
    block = f"{open_}\n{body}\n{close}"
    old = _read(file)
    if old is None:
        nxt = block + "\n"
    elif open_ in old and close in old:
        nxt = re.sub(re.escape(open_) + r"[\s\S]*?" + re.escape(close), lambda _: block, old, count=1)
    else:
        nxt = re.sub(r"\s*\Z", "\n\n", old, count=1) + block + "\n"
    return {"file": file, "old": old, "next": nxt, "changed": nxt != old}


def _claude_settings(file):
    old = _read(file)
    data = {}
    if old:
        try:
            data = json.loads(old)
        except ValueError:
            return {"file": file, "old": old, "next": old, "changed": False, "note": "not valid JSON, left alone"}
    if data.get("permissions") is None:
        data["permissions"] = {}
    perms = data["permissions"]
    deny = dict.fromkeys(perms.get("deny") or [])
    for p in ["node_modules/**", "dist/**", "build/**", "coverage/**", ".angular/**", "**/package-lock.json", "**/yarn.lock", "**/*.min.js", "**/*.map"]:
        deny[f"Read(./{p})"] = None
    perms["deny"] = list(deny)
    nxt = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    return {"file": file, "old": old, "next": nxt, "changed": nxt != old}


def plan(root=None):
    p = lambda f: os.path.join(root or os.getcwd(), f)
    return [
        _upsert_block(p(".cursorignore"), "\n".join(IGNORE), "#"),
        _upsert_block(p(".aiderignore"), "\n".join(IGNORE), "#"),
        _claude_settings(p(os.path.join(".claude", "settings.json"))),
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
