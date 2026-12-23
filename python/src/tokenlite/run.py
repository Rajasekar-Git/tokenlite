"""`tokenlite run -- <cmd...>`: runs a command (no shell), captures stdout and stderr together, prints the trimmed log
and exits with the command's own exit code. Same behaviour as node/src/run.js."""
import os
import re
import subprocess
import sys

META = re.compile(r"([()\][%!^\"`<>&|;, *?])")
IS_WIN = sys.platform == "win32"


def win_quote(arg, double_escape=False):
    """cmd.exe quoting for .cmd/.bat files (the npm, npx, ng and eslint shims on Windows), as cross-spawn does it."""
    a = re.sub(r'(\\*)"', lambda m: m.group(1) * 2 + '\\"', str(arg))
    a = re.sub(r"(\\*)$", lambda m: m.group(1) * 2, a, count=1)
    a = META.sub(r"^\1", f'"{a}"')
    return META.sub(r"^\1", a) if double_escape else a


def win_cmd_line(file, args):
    shim = bool(re.search(r"node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$", file, re.I))
    return " ".join([META.sub(r"^\1", file)] + [win_quote(a, shim) for a in args])


def which_win(cmd, env=None):
    """Finds a program the way the Windows shell would (PATH + PATHEXT). Only used on Windows."""
    env = os.environ if env is None else env
    exts = [e for e in (env.get("PATHEXT") or ".COM;.EXE;.BAT;.CMD").split(";") if e]
    has_ext = any(cmd.lower().endswith(e.lower()) for e in exts)
    dirs = [""] if re.search(r"[\\/]", cmd) else ["."] + [d for d in (env.get("PATH") or env.get("Path") or "").split(os.pathsep) if d]
    for d in dirs:
        for e in ([""] if has_ext else exts):
            f = os.path.join(d, cmd + e) if d else cmd + e
            if os.path.isfile(f):
                return os.path.abspath(f)
    return None


def askpass_shim(home):
    """A tiny launcher for `tokenlite askpass`, because SUDO_ASKPASS, GIT_ASKPASS and SSH_ASKPASS must each be one
    executable path. It holds only paths, never a secret. Written to ~/.tokenlite (or TOKENLITE_HOME)."""
    q = lambda s: "'" + s.replace("'", "'\\''") + "'"
    f = os.path.join(str(home), "askpass-python.cmd" if IS_WIN else "askpass-python")
    body = (f'@"{sys.executable}" -m tokenlite askpass %*\r\n' if IS_WIN
            else f"#!/bin/sh\nexec {q(sys.executable)} -m tokenlite askpass \"$@\"\n")
    os.makedirs(str(home), mode=0o700, exist_ok=True)
    try:
        with open(f, encoding="utf-8", newline="") as fh:
            old = fh.read()
    except OSError:
        old = None
    if old != body:
        with open(f, "w", encoding="utf-8", newline="") as fh:
            fh.write(body)
    os.chmod(f, 0o700)
    return f


def run_env(argv, env=None, tty=None, shim=None):
    """Environment for the command. With a person at a terminal (stdin is a TTY) nothing changes: sudo, ssh and git ask on
    the terminal (/dev/tty) as usual. Without one (an AI tool runs it), password prompts go to a dialog on the screen.
    Variables the user already set are kept: they chose that helper on purpose."""
    env = dict(os.environ if env is None else env)
    if tty is None:
        tty = bool(sys.stdin and sys.stdin.isatty())
    out = dict(env, TOKENLITE_RUN_CMD=" ".join(argv))
    if tty:
        return out
    try:
        f = shim()
    except Exception:
        return out                                     # cannot write the launcher: leave prompts as they are
    for k in ("SUDO_ASKPASS", "GIT_ASKPASS", "SSH_ASKPASS"):
        if not env.get(k):
            out[k] = f
    if not env.get("SSH_ASKPASS") and not env.get("SSH_ASKPASS_REQUIRE"):
        out["SSH_ASKPASS_REQUIRE"] = "force"
    return out


def run_command(argv, env=None, cwd=None):
    """Runs argv, returns {output, code, missing}. Not found: 127. Killed by a signal: 128 + its number."""
    env = os.environ if env is None else env
    args, kw = list(argv), {}
    if IS_WIN:
        found = which_win(argv[0], env)
        if not found:
            return {"output": "", "code": 127, "missing": True}
        args = [found] + list(argv[1:])
        if re.search(r"\.(cmd|bat)$", found, re.I):
            comspec = env.get("ComSpec") or env.get("COMSPEC") or "cmd.exe"
            args = f'"{comspec}" /d /s /c "{win_cmd_line(found, argv[1:])}"'   # a string is passed to Windows as it is
    try:
        p = subprocess.run(args, env=env, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, **kw)
    except PermissionError:
        return {"output": "", "code": 126, "missing": False}
    except (FileNotFoundError, NotADirectoryError):
        return {"output": "", "code": 127, "missing": True}
    code = p.returncode if p.returncode >= 0 else 128 - p.returncode
    return {"output": p.stdout.decode("utf-8", "replace"), "code": code, "missing": False}
