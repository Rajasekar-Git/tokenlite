"""tokenlite: a free local helper that saves paid-AI tokens. Everything runs on this machine.
v0.1 for Python: log trimming, stats and the doctor check need nothing but Python itself.
The local model is optional (pip install "tokenlite[local]") and is reported by `tokenlite doctor`."""
import json
import os
import platform
import sys
import time
import urllib.request
from pathlib import Path

from . import __version__
from .trim import trim_log

HOME = Path(os.environ.get("TOKENLITE_HOME", Path.home() / ".tokenlite"))
STATS = HOME / "stats.jsonl"
MODEL_URL = ("https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF/resolve/"
             "ebb2015119c907b064c512bf053e945850b5875f/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf")

HELP = f"""tokenlite {__version__}: free local helper that saves paid-AI tokens

  tokenlite doctor            check that everything works on this machine (and is not blocked)
  <cmd> | tokenlite trim      shrink a build/test log to the parts that matter, before you paste it to an AI
  tokenlite stats             tokens saved this week

Nothing is sent anywhere. Your code and your AI keys never leave this machine."""


def record(kind, before, after):
    HOME.mkdir(parents=True, exist_ok=True, mode=0o700)
    with open(STATS, "a") as f:
        f.write(json.dumps({"t": time.time(), "kind": kind, "before": before, "after": after}) + "\n")


def doctor(as_json=False):
    rows = []
    add = lambda n, ok, info="": rows.append({"name": n, "ok": ok if ok == "optional" else bool(ok), "info": info})
    add("Python 3.10 or newer", sys.version_info >= (3, 10), platform.python_version())
    add("Log trimming (no model needed)", trim_log("ok\nError: x\n")["after"] > 0, "built in")
    try:
        import llama_cpp  # noqa: F401  (optional extra)
        add("Local engine (llama-cpp-python)", True, "installed")
    except Exception as e:  # not installed, or blocked
        add("Local engine (llama-cpp-python)", "optional", "optional, not installed: " + str(e)[:80])
    try:
        req = urllib.request.Request(MODEL_URL, method="HEAD")
        with urllib.request.urlopen(req, timeout=15) as r:
            add("Model download reachable (huggingface.co)", r.status < 400, "reachable")
    except Exception as e:
        add("Model download reachable (huggingface.co)", "optional", "blocked or offline. On a work network this is usually company policy: ask IT, do not work around it. trim and stats work without it")
    if as_json:
        print(json.dumps({"version": __version__, "platform": f"{sys.platform}-{platform.machine()}", "checks": rows}, indent=2))
    else:
        print(f"tokenlite {__version__} on {sys.platform}-{platform.machine()}\n")
        for r in rows:
            print(f"{'SKIP' if r['ok'] == 'optional' else 'PASS' if r['ok'] else 'FAIL'}  {r['name']}" + (f"  ({r['info']})" if r["info"] else ""))
        print("\nReady." if all(r["ok"] for r in rows) else "\nSome checks failed.")
    return 0 if all(r["ok"] for r in rows[:2]) else 1   # the core must pass; the model parts are optional in v0.1


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    cmd = argv[0] if argv else ""
    if cmd == "doctor":
        return doctor("--json" in argv)
    if cmd == "trim":
        text = Path(argv[1]).read_text(errors="replace") if len(argv) > 1 else ("" if sys.stdin.isatty() else sys.stdin.read())
        if not text:
            print("Pipe a log in, e.g.:  pytest 2>&1 | tokenlite trim", file=sys.stderr); return 1
        r = trim_log(text)
        record("trim", r["before"], r["after"])
        print(r["text"])
        pct = round((1 - r["after"] / r["before"]) * 100) if r["before"] else 0
        print(f"\n[tokenlite] ~{r['before']} -> ~{r['after']} tokens ({pct}% smaller)", file=sys.stderr)
        return 0
    if cmd == "stats":
        since, n, saved = time.time() - 7 * 86400, 0, 0
        if STATS.exists():
            for line in STATS.read_text().splitlines():
                try:
                    r = json.loads(line)
                except ValueError:
                    continue
                if r["t"] >= since:
                    n += 1; saved += max(0, r["before"] - r["after"])
        print(f"Last 7 days: {n} uses, ~{saved} tokens trimmed.")
        return 0
    if cmd in ("--version", "-v"):
        print(__version__); return 0
    print(HELP)
    return 0


if __name__ == "__main__":
    sys.exit(main())
