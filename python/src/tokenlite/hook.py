"""`tokenlite hook`: a Claude Code PreToolUse hook. For a plain, known-noisy Bash command (tests, builds, lint, audit)
it answers with updatedInput that runs the same command through `tokenlite run --`, so only the trimmed output
reaches the model. It never decides permissions (no permissionDecision: the normal permission flow still runs),
never blocks, and fails open: on anything unexpected it prints nothing. Same rules as node/src/hook.js."""
import json
import os
import re

A = re.A
SHELL_META = re.compile(r"[|&;<>()`$\\\n\r*?\[\]{}!#~]")
ENV_ASSIGN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_.,:/@%+-]*$")
SKIP_FLAG = re.compile(r"^(--watch\w*|--help|-h|--version|watch|--ui|serve|dev|start)$", A)
SCRIPT = re.compile(r"^(test|build|lint|e2e|typecheck|check|audit)(:[\w:.-]+)?$", A)
PY = re.compile(r"^(python3?(\.\d+)?|py)$", A)


def _unwrap(w):
    """Leading runners that only start the real tool: `npx jest`, `uv run pytest`, `python -m pytest`."""
    while True:
        if w and w[0] in ("npx", "pnpx", "bunx"):
            w = w[1:]
            if w and w[0] in ("--no", "--yes", "-y"):
                w = w[1:]
            continue
        if len(w) > 1 and w[0] in ("pnpm", "yarn") and w[1] == "exec":
            w = w[2:]
            continue
        if len(w) > 1 and w[0] in ("uv", "poetry", "pipenv", "hatch", "pdm") and w[1] == "run":
            w = w[2:]
            continue
        if len(w) > 1 and PY.match(w[0]) and w[1] == "-m":
            w = w[2:]
            continue
        return w


def is_noisy(words):
    """True when the words name a test runner, build, linter or audit whose output is long and mostly noise."""
    if not words or any(SKIP_FLAG.match(a) or re.search("json", a, re.I) for a in words):
        return False
    w = _unwrap(words)
    if not w:
        return False
    a, b, c = (w + [None, None, None])[:3]
    tool = re.sub(r"^\./", "", a)
    if tool in ("npm", "pnpm", "yarn", "bun"):
        if b in ("test", "t", "audit") or (b in ("run", "run-script") and SCRIPT.match(c or "")):
            return True
        return tool != "npm" and b in ("build", "lint", "typecheck")
    if tool in ("jest", "vitest", "mocha", "karma", "tsc", "eslint", "pytest", "py.test", "tox", "nox", "flake8", "pylint", "mypy", "unittest"):
        return True
    if tool == "ruff":
        return b == "check" or b is None
    if tool == "ng":
        return b in ("test", "t", "build", "b", "lint", "e2e")
    if tool == "go":
        return b in ("test", "build", "vet")
    if tool == "cargo":
        return b in ("test", "build", "check", "clippy")
    if tool in ("mvn", "mvnw"):
        return any(x in ("test", "package", "verify", "install", "compile") for x in w[1:])
    if tool in ("gradle", "gradlew"):
        return any(x in ("test", "build", "check", "assemble") for x in w[1:])
    if tool == "make":
        return b in ("test", "build", "lint", "check")
    if tool == "dotnet":
        return b in ("test", "build")
    return False


def plain_words(cmd):
    """Splits a plain command into words. None for anything a shell would treat specially
    (pipes, redirects, &&, ;, subshells, variables, globs, quotes), so those commands are left alone."""
    if not isinstance(cmd, str) or not cmd.strip() or SHELL_META.search(cmd) or re.search(r"[\"']", cmd):
        return None
    return re.split(r"[ \t]+", cmd.strip())


def _settings_files(cwd, home):
    proj = [d for d in (cwd, os.environ.get("CLAUDE_PROJECT_DIR")) if d]
    out = [os.path.join(home, ".claude", "settings.json")]
    for d in proj:
        out += [os.path.join(d, ".claude", "settings.json"), os.path.join(d, ".claude", "settings.local.json")]
    return out + ["/Library/Application Support/ClaudeCode/managed-settings.json", "/etc/claude-code/managed-settings.json",
                  "C:\\Program Files\\ClaudeCode\\managed-settings.json"]


def guarded_by_rules(words, files):
    """Deny and ask rules are matched against the command the hook returns. A rule written for `npm test` does not match
    `tokenlite run -- npm test`, so if any Bash deny/ask rule could concern this program, leave the command untouched."""
    programs = {re.sub(r"^\./", "", p) for p in (words[0], (_unwrap(words) or [None])[0]) if p}
    for f in files:
        try:
            with open(f, encoding="utf-8") as fh:
                text = fh.read()
        except (OSError, ValueError):
            continue                                            # missing file: no rules there
        try:
            p = json.loads(text).get("permissions") or {}
            rules = list(p.get("deny") or []) + list(p.get("ask") or [])
        except Exception:
            return True
        for r in rules:
            if not isinstance(r, str):
                return True
            if r in ("Bash", "Bash(*)"):
                return True
            m = re.match(r"^Bash\((.*)\)$", r, re.S)
            if not m:
                continue
            first = re.sub(r"^\./", "", re.split(r"[ \t:]", m.group(1).strip())[0])
            if not first or re.search(r"[*?]", first) or first in programs or first == "tokenlite":
                return True
    return False


def rewrite(text, cwd=None, home=None, via="", files=None):
    """The hook's whole job: hook JSON in, hook JSON out ('' = no opinion, Claude Code carries on as usual)."""
    try:
        data = json.loads(text)
        if not isinstance(data, dict) or data.get("tool_name") != "Bash":
            return ""
        if "hook_event_name" in data and data["hook_event_name"] != "PreToolUse":
            return ""
        ti = data.get("tool_input")
        if not isinstance(ti, dict) or ti.get("run_in_background") is True:
            return ""
        words = plain_words(ti.get("command"))
        if not words:
            return ""
        i = 0
        while i < len(words) and ENV_ASSIGN.match(words[i]):
            i += 1
        cmd = words[i:]
        if not cmd or cmd[0] == "tokenlite" or (_unwrap(cmd) or [None])[0] == "tokenlite" or not is_noisy(cmd):
            return ""
        if files is None:
            files = _settings_files(data["cwd"] if isinstance(data.get("cwd"), str) else (cwd or os.getcwd()),
                                    home or os.path.expanduser("~"))
        if guarded_by_rules(cmd, files):
            return ""
        prefix = "npx --no tokenlite" if via == "npx" else "tokenlite"
        new = dict(ti)
        new["command"] = " ".join(words[:i] + [prefix, "run", "--"] + cmd)
        out = {"hookSpecificOutput": {"hookEventName": "PreToolUse", "updatedInput": new}}
        return json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    except Exception:
        return ""
