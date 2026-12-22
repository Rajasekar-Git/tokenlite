"""tokenlite: a free local helper that saves paid-AI tokens. Everything runs on this machine.
Same commands, flags and output as the Node version. Nothing here needs more than Python itself:
no network access, no model, no extra packages. Plain `pip install tokenlite` is the whole install."""
import json
import os
import platform
import re
import sys
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import __version__
from .audit import compact_audit
from .diff import compact_diff
from .files import list_files, read_text
from .focus import focus_from_text, parse_focus, plain_words
from .init import apply, plan
from .map import build_map
from .pack import js_round, pack
from .sonar import compact_sonar
from .trim import estimate_tokens, trim_log

HOME = Path(os.environ.get("TOKENLITE_HOME", Path.home() / ".tokenlite"))
STATS = HOME / "stats.jsonl"

HELP = f"""tokenlite {__version__}: free local helper that saves paid-AI tokens

  tokenlite doctor            check that everything works on this machine (and is not blocked)
  tokenlite init              one-time per project: tell AI tools what to skip and to answer briefly
  <cmd> | tokenlite trim      shrink a build/test log to the errors that matter (groups repeats)
  tokenlite map [folder]      one-page map of files, classes and functions, instead of opening them all
  tokenlite pack <paths>      bundle just the files a task needs, comments stripped  [--budget=8000]
                              [--focus=name,word | --focus-from=task.md] keep those functions whole
  tokenlite diff              compact staged diff: no lockfiles, build output or whitespace  [--all, --base=main]
  tokenlite count [paths]     how many tokens these files would cost an AI
  npm audit --json | tokenlite audit   vulnerable packages: safe fixes vs breaking (major) upgrades
  tokenlite sonar issues.json          Sonar issues grouped by rule, worst first  [--min=critical]
  tokenlite stats             tokens saved this week

Nothing is sent anywhere. Your code and your AI keys never leave this machine."""


def record(kind, before, after):
    """Local only: a line per action in ~/.tokenlite/stats.jsonl (same format as Node). Never sent anywhere."""
    HOME.mkdir(parents=True, exist_ok=True, mode=0o700)
    t = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    fd = os.open(STATS, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
    with open(fd, "a", encoding="utf-8") as f:
        f.write(json.dumps({"t": t, "kind": kind, "before": before, "after": after}, ensure_ascii=False, separators=(",", ":")) + "\n")


def _when(t):
    if isinstance(t, (int, float)):            # older Python versions wrote epoch seconds
        return datetime.fromtimestamp(t, timezone.utc)
    return datetime.fromisoformat(t.replace("Z", "+00:00"))


def summary(days=7):
    count = saved = local = 0
    if not STATS.exists():
        return {"count": 0, "saved": 0, "local": 0}
    since = datetime.now(timezone.utc) - timedelta(days=days)
    for line in STATS.read_text(encoding="utf-8", errors="replace").split("\n"):
        if not line:
            continue
        try:
            r = json.loads(line)
            if _when(r["t"]) < since:
                continue
            count += 1
            if r["kind"] == "local":
                local += r["before"]
            else:
                saved += max(0, r["before"] - r["after"])
        except (ValueError, TypeError, KeyError, AttributeError, OverflowError, OSError):
            continue                           # skip a broken line
    return {"count": count, "saved": saved, "local": local}


def saved_text(r):
    pct = max(0, js_round((1 - r["after"] / r["before"]) * 100)) if r["before"] else 0
    return f"~{r['before']} -> ~{r['after']} tokens ({pct}% smaller)"


def num(s, default):
    """Reads a number flag the way Node's +value does, keeping whole numbers whole."""
    if s is None:
        return default
    if not s.strip():
        return 0                                # +"" is 0 in JavaScript
    try:
        v = float(s)
    except ValueError:
        return float("nan")
    return int(v) if v.is_integer() else v


def err(*a):
    print(*a, file=sys.stderr)


def doctor(as_json=False):
    rows = []
    add = lambda n, ok, info="": rows.append({"name": n, "ok": ok if ok == "optional" else bool(ok), "info": info})
    add("Python 3.10 or newer", sys.version_info >= (3, 10), platform.python_version())
    add("Log trimming", trim_log("ok\nError: x\n")["after"] > 0, "built in")
    try:
        git = "git version" in subprocess.run(["git", "--version"], capture_output=True, text=True).stdout
    except OSError:
        git = False
    add("git (for map, count and diff in repos)", True if git else "optional",
        "found" if git else "not found: map and count still work by walking folders; diff needs git")
    if as_json:
        print(json.dumps({"version": __version__, "platform": f"{sys.platform}-{platform.machine()}", "checks": rows}, indent=2))
        return 0
    print(f"tokenlite {__version__} on {sys.platform}-{platform.machine()}\n")
    for r in rows:
        print(f"{'SKIP' if r['ok'] == 'optional' else 'PASS' if r['ok'] else 'FAIL'}  {r['name']}" + (f"  ({r['info']})" if r["info"] else ""))
    bad = sum(1 for r in rows if not r["ok"])
    print(f"\n{bad} check(s) failed." if bad else "\nReady. No downloads, no network, nothing leaves this machine.")
    return 1 if bad else 0


def _read_file(path):
    try:
        with open(path, encoding="utf-8", errors="replace", newline="") as fh:
            return fh.read()
    except FileNotFoundError:
        raise OSError(f"ENOENT: no such file or directory, open '{path}'") from None
    except IsADirectoryError:
        raise OSError("EISDIR: illegal operation on a directory, read") from None


def _read_input(args):
    if args:
        return _read_file(args[0])
    if sys.stdin is None or sys.stdin.isatty():
        return ""
    return sys.stdin.buffer.read().decode("utf-8", "replace")   # raw bytes: keep \r progress lines as they are


def run(cmd, rest):
    flag = lambda f: f in rest
    args = [a for a in rest if not a.startswith("--")]
    opt = lambda name, default: next((a.split("=")[1] for a in rest if a.startswith(f"--{name}=")), default)

    if cmd == "doctor":
        return doctor(flag("--json"))
    if cmd == "trim":
        text = _read_input(args)
        if not text:
            return err("Pipe a log in, e.g.:  npm test 2>&1 | tokenlite trim")
        r = trim_log(text)
        record("trim", r["before"], r["after"])
        print(r["text"])
        return err(f"\n[tokenlite] {saved_text(r)}")
    if cmd == "init":
        steps, dry = plan(), flag("--dry-run")
        if not dry:
            apply(steps)
        for st in steps:
            state = ("would update" if dry else "created" if st["old"] is None else "updated") if st["changed"] else "unchanged"
            note = f"  ({st['note']})" if st.get("note") else ""
            print(f"{state}  {os.path.relpath(st['file'])}{note}")
        return print("\nDry run: nothing written." if dry else "\nDone. Commit these files so your whole team gets them.")
    if cmd == "map":
        r = build_map(args or ["."], max_tokens=num(opt("max", None), 2000))
        if not r["files"]:
            tops = {}
            for f in list_files(["."]):
                if re.search(r"\.(tsx?|jsx?|mjs|py)$", f) and "/" in f:
                    top = f.split("/")[0]
                    tops[top] = tops.get(top, 0) + 1
            tips = [f"  tokenlite map {d}    ({n} code files)" for d, n in sorted(tops.items(), key=lambda x: -x[1])[:8]]
            return err(f"No TypeScript, JavaScript or Python files under {' '.join(args) or 'this folder'}."
                       + ("\nTry one of these:\n" + "\n".join(tips) if tips else ""))
        record("map", r["before"], r["after"])
        print(r["text"])
        if r["after"] >= r["before"]:
            return err(f"\n[tokenlite] These files are already small (~{r['before']} tokens): just read them.")
        return err(f"\n[tokenlite] {r['files']} file{'' if r['files'] == 1 else 's'} mapped. Reading them all: {saved_text(r)}")
    if cmd == "pack":
        focus, names = parse_focus(opt("focus", "")), []
        if opt("focus-from", None):
            task = _read_file(opt("focus-from", None))
            focus = parse_focus(" ".join(focus + focus_from_text(task)))
            names = plain_words(task, focus)
        r = pack(args, budget=num(opt("budget", None), 8000), focus=focus, names=names)
        record("pack", r["before"], r["after"])
        print(r["text"])
        return err(f"\n[tokenlite] {r['included']} of {r['files']} files packed: {saved_text(r)}")
    if cmd == "diff":
        r = compact_diff(staged=not flag("--all"), base=opt("base", None))
        if not r["files"]:
            return err("No changes." if flag("--all") else "Nothing staged. Run  git add  first, or use  tokenlite diff --all")
        record("diff", r["before"], r["after"])
        print(r["text"])
        return err(f"\n[tokenlite] {r['files']} files, {r['dropped']} left out: {saved_text(r)}")
    if cmd == "count":
        files = list_files(args or ["."])
        sizes = sorted(((f, estimate_tokens(read_text(f) or "")) for f in files), key=lambda x: -x[1])
        total, dirs = sum(t for _, t in sizes), {}
        for f, t in sizes:
            d = "/".join(f.split("/")[:-1][:2]) or "."
            dirs[d] = dirs.get(d, 0) + t
        print("By folder:")
        for d, t in sorted(dirs.items(), key=lambda x: -x[1])[:10]:
            print(f"{str(t).rjust(8)}  {'(top level)' if d == '.' else d + '/'}")
        print("\nBiggest files:")
        for f, t in sizes[:10]:
            print(f"{str(t).rjust(8)}  {f}")
        if len(sizes) > 10:
            print(f"          ... {len(sizes) - 10} more files")
        return print(f"\n~{total} tokens in {len(files)} files (node_modules, build output, lockfiles and binaries not counted).")
    if cmd == "audit":
        text = _read_input(args)
        if not text.strip():
            return err("Pipe npm audit in:  npm audit --json | tokenlite audit")
        r = compact_audit(text)
        record("audit", r["before"], r["after"])
        print(r["text"])
        return err(f"\n[tokenlite] {saved_text(r)}")
    if cmd == "sonar":
        text = "\n".join(_read_file(f) for f in args) if args else _read_input([])
        if not text.strip():
            return err("Give the Sonar JSON (web API api/issues/search):  tokenlite sonar issues.json")
        r = compact_sonar(text, min=opt("min", None), max_rules=num(opt("max", None), 30))
        record("sonar", r["before"], r["after"])
        print(r["text"])
        return err(f"\n[tokenlite] {saved_text(r)}")
    if cmd == "stats":
        s = summary(7)
        return print(f"Last 7 days: {s['count']} uses, ~{s['saved']} tokens saved.")
    if cmd in ("--version", "-v"):
        return print(__version__)
    print(HELP)


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    try:
        return run(argv[0] if argv else "", argv[1:]) or 0
    except Exception as e:
        err(f"tokenlite: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
