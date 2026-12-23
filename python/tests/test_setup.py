"""run, hook, init --auto, setup and askpass. The fixtures and expected values (including hashes) are the same in
node/test/setup.test.js: equal values there and here mean both implementations give byte-identical output."""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

import _src  # noqa: F401  (run from a checkout without installing)
from fixtures import FIXTURES
from tokenlite.askpass import backend, dialog_text
from tokenlite.hook import is_noisy, plain_words, rewrite
from tokenlite.init import apply, plan
from tokenlite.run import run_env
from tokenlite.setup import apply_steps, detect_project, detect_tools, plan_setup, plan_undo, setup_report
from tokenlite.trim import trim_log

SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src")
tmp = home = None


def sha(s):
    return hashlib.sha256(s.encode("utf-8")).hexdigest()[:16]


def compact(x):
    return json.dumps(x, ensure_ascii=False, separators=(",", ":"))


def write(root, files):
    for f, s in files.items():
        p = os.path.join(root, *f.split("/"))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        if s is not None:
            with open(p, "w", encoding="utf-8", newline="") as fh:
                fh.write(s)


def snapshot(root):
    out = []
    for d, dirs, files in os.walk(root):
        for f in files:
            out.append(os.path.relpath(os.path.join(d, f), root).replace(os.sep, "/"))
    parts = []
    for r in sorted(out):
        with open(os.path.join(root, *r.split("/")), encoding="utf-8", newline="") as fh:
            parts.append(f"=== {r} ===\n{fh.read()}")
    return "\n".join(parts)


PROJECTS = {
    "angular": {
        "package.json": compact({"name": "shop", "scripts": {"start": "ng serve", "build": "ng build", "test": "ng test", "lint": "ng lint"},
                                 "dependencies": {"@angular/core": "^18.0.0"}, "devDependencies": {"typescript": "~5.4.0"}}),
        "angular.json": '{"projects":{}}', "tsconfig.json": "{}",
        "CLAUDE.md": "# Shop\nUse signals.\n",
        ".claude/settings.json": compact({"permissions": {"allow": ["Bash(npm test)"]},
                                          "hooks": {"PreToolUse": [{"matcher": "Edit", "hooks": [{"type": "command", "command": "prettier --check"}]}]}}),
        ".github/copilot-instructions.md": "Be brief.\n",
    },
    "python": {
        "pyproject.toml": '[project]\nname = "api"\ndependencies = ["fastapi"]\n\n[tool.ruff]\nline-length = 100\n\n[tool.pytest.ini_options]\naddopts = "-q"\n',
        "poetry.lock": "", "tests/test_x.py": "", ".cursorrules": "Be nice.\n", "Makefile": "test:\n\tpytest\n",
    },
    "mixed": {
        "package.json": compact({"scripts": {"test": "vitest run", "build": "tsc -p ."}, "devDependencies": {"typescript": "5"}}),
        "pnpm-lock.yaml": "", "requirements-dev.txt": "pytest\nflake8\n", "go.mod": "module x\n",
        "AGENTS.md": "# Agents", ".aider.conf.yml": "read: [NOTES.md]\n", ".continue/config.yaml": "name: x\n", "GEMINI.md": "Gem.\n",
    },
    "empty": {"README.md": "hi\n"},
}

DETECTED = {
    "angular": {"stack": ["Node.js", "TypeScript", "Angular"], "commands": {"test": ["npm test -- --watch=false"], "build": ["npm run build"], "lint": ["npm run lint"], "audit": ["npm audit"]}, "tools": ["claude", "copilot"]},
    "python": {"stack": ["Python", "FastAPI"], "commands": {"test": ["poetry run python -m pytest", "make test"], "build": [], "lint": ["poetry run ruff check ."], "audit": []}, "tools": ["cursor"]},
    "mixed": {"stack": ["Node.js", "TypeScript", "Python", "Go"], "commands": {"test": ["pnpm test", "python -m pytest", "go test ./..."], "build": ["pnpm run build", "go build ./..."], "lint": ["flake8", "go vet ./..."], "audit": ["pnpm audit"]}, "tools": ["codex", "gemini", "aider", "continue"]},
    "empty": {"stack": [], "commands": {"test": [], "build": [], "lint": [], "audit": []}, "tools": []},
}

# sha of the setup report and of the whole project after `setup`; equal in node/test/setup.test.js.
HASHES = {
    "angular": ["44c6897a52aab22c", "d1dcccf495528e3d"],
    "python": ["0c84fc233ec048f0", "d5f09a548d07d7bd"],
    "mixed": ["5374eac7c8c3c349", "0cf36a21a50eaf29"],
    "empty": ["74898216172d2059", "49646b4969cbeff6"],
}


def hook_in(command, **extra):
    return compact({"session_id": "s", "hook_event_name": "PreToolUse", "tool_name": "Bash",
                    "tool_input": {"command": command, "description": "d", **extra}, "tool_use_id": "t"})


def wrapped(cmd2, **extra):
    return compact({"hookSpecificOutput": {"hookEventName": "PreToolUse", "updatedInput": {"command": cmd2, "description": "d", **extra}}})


HOOK_CASES = [
    ("npm test", "tokenlite run -- npm test"),
    ("CI=1 npx jest --ci", "CI=1 tokenlite run -- npx jest --ci"),
    ("uv run pytest -x tests/test_api.py::test_create", "tokenlite run -- uv run pytest -x tests/test_api.py::test_create"),
    ("python -m unittest discover -s tests", "tokenlite run -- python -m unittest discover -s tests"),
    ("ng build --configuration production", "tokenlite run -- ng build --configuration production"),
    ("npm run lint:fix", "tokenlite run -- npm run lint:fix"),
    ("./gradlew clean test", "tokenlite run -- ./gradlew clean test"),
    ("cargo test", "tokenlite run -- cargo test"),
    ("npm audit", "tokenlite run -- npm audit"),
    ("npm test | tail -5", ""), ("npm test > out.txt 2>&1", ""), ("cd web && npm test", ""), ("npm test; echo done", ""),
    ("tokenlite run -- npm test", ""), ("npx tokenlite run -- npm test", ""), ("npm audit --json", ""), ("ng test --watch", ""),
    ('pytest -k "slow and not db"', ""), ("ls -la", ""), ("git status", ""), ("npm install", ""), ("echo $(npm test)", ""), ("", ""),
]


def setUpModule():
    global tmp, home
    tmp = tempfile.mkdtemp(prefix="tokenlite-setup-")
    home = os.path.join(tmp, "home")


def tearDownModule():
    shutil.rmtree(tmp, ignore_errors=True)


def cli(args, input="", env=None, cwd=None):
    e = dict(os.environ, TOKENLITE_HOME=home, PYTHONPATH=SRC + os.pathsep + os.environ.get("PYTHONPATH", ""), **(env or {}))
    return subprocess.run([sys.executable, "-m", "tokenlite", *args], input=input.encode("utf-8"), env=e, cwd=cwd,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE)


class SetupTest(unittest.TestCase):
    def test_setup_on_fixtures(self):
        for name in PROJECTS:
            with self.subTest(name):
                root = os.path.join(tmp, name)
                write(root, PROJECTS[name])
                original = snapshot(root)
                proj = detect_project(root)
                self.assertEqual({**proj, "tools": detect_tools(root)}, DETECTED[name])
                p = plan_setup(root, via="")
                report = setup_report(root, p)
                apply_steps(root, p["steps"])
                after1 = snapshot(root)
                self.assertEqual([sha(report), sha(after1)], HASHES[name])
                for f, s in PROJECTS[name].items():
                    if s is not None and f != ".claude/settings.json":
                        with open(os.path.join(root, *f.split("/")), encoding="utf-8", newline="") as fh:
                            self.assertIn(s, fh.read(), f"{f} keeps the user's content")
                again = plan_setup(root, via="")
                self.assertTrue(all(not s["changed"] for s in again["steps"]), "second run changes nothing")
                self.assertRegex(setup_report(root, again), r"nothing to change: already set up")
                u = plan_undo(root)
                apply_steps(root, u["steps"], u["dirs"])
                self.assertEqual(snapshot(root), original, "undo restores every file byte for byte")

    def test_setup_keeps_settings_and_hooks(self):
        root = os.path.join(tmp, "angular2")
        write(root, PROJECTS["angular"])
        p = plan_setup(root)
        apply_steps(root, p["steps"])
        apply_steps(root, plan_setup(root)["steps"])
        path = os.path.join(root, ".claude", "settings.json")
        with open(path, encoding="utf-8") as fh:
            s = json.load(fh)
        self.assertEqual(s["permissions"]["allow"], ["Bash(npm test)"])
        self.assertEqual(len(s["hooks"]["PreToolUse"]), 2)
        self.assertEqual(s["hooks"]["PreToolUse"][0], {"matcher": "Edit", "hooks": [{"type": "command", "command": "prettier --check"}]})
        self.assertEqual(s["hooks"]["PreToolUse"][1], {"matcher": "Bash", "hooks": [{"type": "command", "command": "tokenlite hook", "timeout": 10, "onFailure": "continue"}]})
        r = setup_report(root, p)
        self.assertRegex(r, r"Claude Code: enforced by a hook")
        self.assertRegex(r, r"GitHub Copilot: instructions only\. The model is asked to follow them; nothing enforces it\.")
        s["env"] = {"FOO": "1"}
        with open(path, "w", encoding="utf-8", newline="") as fh:
            fh.write(json.dumps(s, indent=2) + "\n")
        u = plan_undo(root)
        apply_steps(root, u["steps"], u["dirs"])
        with open(path, encoding="utf-8") as fh:
            back = json.load(fh)
        self.assertEqual(back, {"permissions": {"allow": ["Bash(npm test)"]}, "hooks": {"PreToolUse": [{"matcher": "Edit", "hooks": [{"type": "command", "command": "prettier --check"}]}]}, "env": {"FOO": "1"}})

    def test_init_auto_merges_hook(self):
        root = os.path.join(tmp, "init-auto")
        path = os.path.join(root, ".claude", "settings.json")
        write(root, {".claude/settings.json": compact({"model": "x", "hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "guard.sh"}]}], "Stop": []}})})
        apply(plan(root))
        with open(path, encoding="utf-8") as fh:
            self.assertEqual(len(json.load(fh)["hooks"]["PreToolUse"]), 1)
        apply(plan(root, auto=True))
        apply(plan(root, auto=True))
        with open(path, encoding="utf-8", newline="") as fh:
            text = fh.read()
        s = json.loads(text)
        self.assertEqual(s["model"], "x")
        self.assertEqual(s["hooks"]["Stop"], [])
        self.assertEqual([[h["command"] for h in g["hooks"]] for g in s["hooks"]["PreToolUse"]], [["guard.sh"], ["tokenlite hook"]])
        self.assertTrue(all(not st["changed"] for st in plan(root, auto=True)))
        self.assertEqual(sha(text), "085d4364ab11499a")
        write(root, {".claude/settings.json": '{"hooks": "oops"}'})
        st = next(x for x in plan(root, auto=True) if x["file"].endswith("settings.json"))
        self.assertRegex(st["note"], r"hook not added")
        self.assertEqual(json.loads(st["next"])["hooks"], "oops")

    def test_hook_rewrites(self):
        for cmd, out in HOOK_CASES:
            self.assertEqual(rewrite(hook_in(cmd), files=[]), wrapped(out) if out else "", cmd)
        self.assertEqual(rewrite(hook_in("npm test", timeout=60000), files=[]), wrapped("tokenlite run -- npm test", timeout=60000))
        self.assertEqual(rewrite(hook_in("npm test"), files=[], via="npx"), wrapped("npx --no tokenlite run -- npm test"))
        self.assertEqual(rewrite(hook_in("npm test", run_in_background=True), files=[]), "")
        self.assertEqual(rewrite(compact({"tool_name": "Edit", "tool_input": {"file_path": "a", "command": "npm test"}}), files=[]), "")
        for bad in ["", "not json", '{"tool_name":"Bash"}', '{"tool_name":"Bash","tool_input":"npm test"}', "[1,2]", "null",
                    '{"tool_name":"Bash","tool_input":{"command":42}}']:
            self.assertEqual(rewrite(bad, files=[]), "", bad)
        self.assertEqual(plain_words("npm   test"), ["npm", "test"])
        self.assertTrue(is_noisy(["pnpm", "exec", "vitest", "run"]) and not is_noisy(["npm", "start"]))

    def test_hook_respects_deny_and_ask_rules(self):
        f = os.path.join(tmp, "rules.json")
        for rules, out in [({"deny": ["Bash(npm publish:*)"]}, ""), ({"ask": ["Bash(npm run deploy)"]}, ""), ({"deny": ["Bash(*)"]}, ""),
                           ({"deny": ["Bash(rm -rf *)", "Read(./.env)"]}, "tokenlite run -- npm test"), ({"allow": ["Bash(npm test)"]}, "tokenlite run -- npm test")]:
            with open(f, "w", encoding="utf-8") as fh:
                fh.write(compact({"permissions": rules}))
            self.assertEqual(rewrite(hook_in("npm test"), files=[f]), wrapped(out) if out else "", rules)
        with open(f, "w", encoding="utf-8") as fh:
            fh.write("{broken")
        self.assertEqual(rewrite(hook_in("npm test"), files=[f]), "")

    def test_hook_command_fails_open(self):
        for inp in ["garbage", "", hook_in("ls")]:
            r = cli(["hook"], input=inp)
            self.assertEqual(r.returncode, 0)
            self.assertEqual(r.stdout, b"")
        r = cli(["hook"], input=hook_in("npm test"), cwd=tmp, env={"HOME": home, "USERPROFILE": home, "CLAUDE_PROJECT_DIR": ""})
        self.assertEqual(r.returncode, 0)
        out = json.loads(r.stdout)["hookSpecificOutput"]
        self.assertEqual(out["updatedInput"]["command"], "tokenlite run -- npm test")
        self.assertNotIn("permissionDecision", out, "never approves on its own")

    def test_run_keeps_exit_code_and_trims(self):
        for code in (0, 1, 7, 255):
            self.assertEqual(cli(["run", "--", sys.executable, "-c", f"import sys; sys.exit({code})"]).returncode, code)
        miss = cli(["run", "--", "no-such-command-tokenlite-test"])
        self.assertEqual(miss.returncode, 127)
        self.assertIn(b"command not found: no-such-command-tokenlite-test", miss.stderr)
        log = FIXTURES["angular build (ng build)"]["log"]
        f = os.path.join(tmp, "build.log")
        with open(f, "w", encoding="utf-8", newline="") as fh:
            fh.write(log)
        prog = (f"import sys; sys.stdout.write(open({f!r}, encoding='utf-8', newline='').read()); sys.stdout.flush(); "
                "sys.stderr.write('Error: boom\\n'); sys.exit(3)")
        r = cli(["run", "--", sys.executable, "-c", prog])
        self.assertEqual(r.returncode, 3)
        self.assertEqual(r.stdout.decode("utf-8"), trim_log(log + "Error: boom\n")["text"] + "\n")
        self.assertRegex(r.stderr.decode("utf-8"), r"\[tokenlite\] .*smaller")
        self.assertEqual(cli(["run", "--", sys.executable, "-c", "print('short and fine')"]).stdout.replace(b"\r\n", b"\n"), b"short and fine\n")
        self.assertEqual(cli(["run"]).returncode, 2)

    def test_askpass_dialog_and_test_backend(self):
        self.assertEqual(dialog_text("Password for 'https://me@github.com': ", {"TOKENLITE_RUN_CMD": "git push"}),
                         "Password for 'https://me@github.com':\n\nRequested by: git push\n\nThe AI tool does not see what you type. Cancel if you did not expect this command.")
        self.assertEqual(backend({"TOKENLITE_ASKPASS_BACKEND": "fake"}, "darwin"), "osascript")
        self.assertEqual(backend({"TOKENLITE_ASKPASS_BACKEND": "fake", "TOKENLITE_TEST": "1"}, "darwin"), "fake")
        self.assertIsNone(backend({"PATH": ""}, "linux"))
        env = {"TOKENLITE_TEST": "1", "TOKENLITE_ASKPASS_BACKEND": "fake"}
        ok = cli(["askpass", "Password:"], env={**env, "TOKENLITE_ASKPASS_FAKE_ANSWER": "s3cret"})
        self.assertEqual((ok.returncode, ok.stdout), (0, b"s3cret\n"))
        no = cli(["askpass", "Password:"], env={k: v for k, v in env.items()})
        self.assertEqual((no.returncode, no.stdout), (1, b""))

    def test_run_env_askpass_only_without_terminal(self):
        shim = lambda: "/x/askpass"
        self.assertNotIn("SUDO_ASKPASS", run_env(["sudo", "-A", "ls"], env={}, tty=True, shim=shim))
        e = run_env(["git", "push"], env={"GIT_ASKPASS": "/mine"}, tty=False, shim=shim)
        self.assertEqual([e["SUDO_ASKPASS"], e["GIT_ASKPASS"], e["SSH_ASKPASS"], e["SSH_ASKPASS_REQUIRE"], e["TOKENLITE_RUN_CMD"]],
                         ["/x/askpass", "/mine", "/x/askpass", "force", "git push"])

        def broken():
            raise OSError("read-only")
        self.assertNotIn("SUDO_ASKPASS", run_env(["x"], env={}, tty=False, shim=broken))

    def test_run_secret_never_in_output(self):
        secret = "Tr0ub4dor&3-not-for-the-AI"
        prog = ("import os, subprocess, sys\n"
                "pw = subprocess.run([os.environ['SUDO_ASKPASS'], '[sudo] password for me:'], stdout=subprocess.PIPE, "
                "shell=sys.platform == 'win32').stdout.decode().rstrip('\\r\\n')\n"
                "ok = pw == os.environ['EXPECTED']\nprint('auth ok' if ok else 'auth failed')\nsys.stdout.flush()\n"
                "sys.stderr.write('Error: example failure line\\n')\nsys.exit(0 if ok else 1)\n")
        env = {"TOKENLITE_TEST": "1", "TOKENLITE_ASKPASS_BACKEND": "fake", "TOKENLITE_ASKPASS_FAKE_ANSWER": secret, "EXPECTED": secret}
        r = cli(["run", "--", sys.executable, "-c", prog], env=env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn(b"auth ok", r.stdout)
        self.assertNotIn(secret.encode(), r.stdout + r.stderr, "secret must not reach the output")
        for f in os.listdir(home):
            with open(os.path.join(home, f), encoding="utf-8", errors="replace") as fh:
                self.assertNotIn(secret, fh.read(), f)


if __name__ == "__main__":
    unittest.main()
