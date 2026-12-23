"""`tokenlite askpass [prompt]`: an ASKPASS helper for sudo -A, git and ssh. It shows the operating system's own
password dialog with the program's prompt and the command that asked (TOKENLITE_RUN_CMD, set by `tokenlite run`),
prints the answer once on its own stdout (read straight from the pipe by the program that asked), and exits.
The secret is never written to a file, log, cache or the stats. Cancel: exit 1, nothing on stdout.
Same behaviour as node/src/askpass.js."""
import os
import shutil
import subprocess
import sys


def dialog_text(prompt, env=None):
    env = os.environ if env is None else env
    cmd = env.get("TOKENLITE_RUN_CMD")
    return (f"{(prompt or '').strip() or 'Password:'}\n\nRequested by: {cmd or '(a program not started by tokenlite run)'}\n\n"
            "The AI tool does not see what you type. Cancel if you did not expect this command.")


def backend(env=None, platform=None):
    """The fake backend exists only for tests. It needs TOKENLITE_TEST=1 as well, and always says so on stderr."""
    env = os.environ if env is None else env
    platform = platform or sys.platform
    if env.get("TOKENLITE_ASKPASS_BACKEND") == "fake" and env.get("TOKENLITE_TEST") == "1":
        return "fake"
    if platform == "darwin":
        return "osascript"
    if platform == "win32":
        return "powershell"
    gui = env.get("DISPLAY") or env.get("WAYLAND_DISPLAY")
    path = env.get("PATH", "")
    if gui and shutil.which("zenity", path=path):
        return "zenity"
    if gui and shutil.which("kdialog", path=path):
        return "kdialog"
    if shutil.which("systemd-ask-password", path=path):
        return "systemd-ask-password"
    return None


def ask(prompt, env=None):
    """Returns (code, secret); secret is None when cancelled or failed. The text reaches the dialog as an argument or
    environment variable, never pasted into a script, so quotes in a prompt cannot change what runs."""
    env = dict(os.environ if env is None else env)
    text = dialog_text(prompt, env)
    kind = backend(env)

    def run(args, extra=None):
        return subprocess.run(args, env=dict(env, **(extra or {})), stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    if kind == "fake":
        sys.stderr.write("tokenlite askpass: test backend (TOKENLITE_TEST=1), no dialog shown\n")
        ans = env.get("TOKENLITE_ASKPASS_FAKE_ANSWER")
        return (1, None) if ans is None else (0, ans)
    try:
        if kind == "osascript":
            r = run(["osascript", "-e", "on run argv", "-e",
                     'display dialog (item 1 of argv) default answer "" with hidden answer with title "tokenlite: password requested" with icon caution',
                     "-e", "return text returned of result", "-e", "end run", text])
        elif kind == "powershell":
            r = run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                     "$c = Get-Credential -UserName $env:USERNAME -Message $env:TOKENLITE_ASKPASS_TEXT; if (-not $c) { exit 1 }; "
                     '[Console]::Out.Write($c.GetNetworkCredential().Password + "`n")'], {"TOKENLITE_ASKPASS_TEXT": text})
        elif kind == "zenity":
            r = run(["zenity", "--entry", "--hide-text", "--title=tokenlite: password requested", f"--text={text}"])
        elif kind == "kdialog":
            r = run(["kdialog", "--title", "tokenlite: password requested", "--password", text])
        elif kind == "systemd-ask-password":
            r = run(["systemd-ask-password", text.split("\n")[0] + " (for: " + (env.get("TOKENLITE_RUN_CMD") or "unknown command") + ")"])
        else:
            sys.stderr.write("tokenlite askpass: no password dialog found (needs osascript, PowerShell, zenity, kdialog or systemd-ask-password)\n")
            return 1, None
    except OSError:
        return 1, None
    if r.returncode != 0:
        return 1, None
    out = r.stdout.decode("utf-8", "replace")
    return 0, out[:-2] if out.endswith("\r\n") else out[:-1] if out.endswith("\n") else out


def askpass_main(args):
    code, secret = ask(" ".join(args))
    if code == 0 and secret is not None:
        sys.stdout.buffer.write((secret + "\n").encode("utf-8"))
        sys.stdout.flush()
    return code
