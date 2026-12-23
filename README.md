# tokenlite

A free, local helper for developers. It does the cheap work on your own machine so your paid AI
(Claude, Copilot, ChatGPT…) uses fewer tokens.

- **Runs only on your machine.** No server, no account, no telemetry. Your code and your AI keys never leave it.
- **Installs like any library.** `npm i -g tokenlite` or `pip install tokenlite`, and that is all: no dependencies,
  no model download, no network access, no admin rights, no extra apps.
- **Open source**, Apache-2.0.

## Install

    npm i -g tokenlite          # for yourself, works in every project
    npm i -D tokenlite          # for a team: everyone gets the same version
    pip install tokenlite       # Python 3.10+: same commands, same output

Updates: `npm outdated -g tokenlite` or `pip list --outdated` shows a newer version; `npm i -g tokenlite@latest` or
`pip install -U tokenlite` installs it. (tokenlite itself never checks online.)
    npx tokenlite doctor        # try it without installing

## Quick start: one command per project

    npx tokenlite setup                          # or: pipx run tokenlite setup
    pip install tokenlite && tokenlite setup     # or install first, then run it

`setup` looks at the project and prints a plan before it changes anything:

- **Your stack and its real commands**: from `package.json` scripts, `angular.json`, `pyproject.toml`,
  `requirements*.txt`, `go.mod`, `Cargo.toml`, `pom.xml`, `build.gradle` and `Makefile` targets
  (for example `npm test -- --watch=false`, `poetry run python -m pytest`, `make test`).
- **The AI tools this project uses**, and for each one the tokenlite rules plus "run tests, builds, lint and audits as
  `tokenlite run -- <command>`" with those exact commands filled in, and when to use `map`, `pack --focus-from` and
  `diff`. Everything goes inside `tokenlite:start` / `tokenlite:end` markers, so a re-run updates it in place and your
  own text is never touched.

| Tool | Found by | What setup writes | Enforced? |
|---|---|---|---|
| Claude Code | `.claude/` or `CLAUDE.md` | section in `CLAUDE.md`; in `.claude/settings.json` the PreToolUse hook and the Read deny rules | **yes**, by the hook |
| Cursor | `.cursor/` or `.cursorrules` | `.cursor/rules/tokenlite.mdc` (`alwaysApply: true`) | no, instructions |
| GitHub Copilot | `.github/copilot-instructions.md` or `.github/instructions/` | section in `.github/copilot-instructions.md` | no, instructions |
| OpenAI Codex | `.codex/` or `AGENTS.md` | section in `AGENTS.md` | no, instructions |
| Gemini CLI | `.gemini/` or `GEMINI.md` | section in `GEMINI.md` | no, instructions |
| Aider | `.aider.conf.yml`, `CONVENTIONS.md` or `.aider.chat.history.md` | section in `CONVENTIONS.md`, and `read: CONVENTIONS.md` in `.aider.conf.yml` (if you already have a `read:` list, setup asks you to add it yourself) | no, instructions |
| Windsurf (now Devin Desktop) | `.windsurf/`, `.windsurfrules` or `.devin/` | section in `AGENTS.md` (read as an always-on rule) | no, instructions |
| Continue | `.continue/` | `.continue/rules/tokenlite.md` (`alwaysApply: true`) | no, instructions |

Only tools found in the project are set up. If none is found, setup writes `AGENTS.md`, which Codex, Copilot's
agent, Cursor and Windsurf/Devin read. "Instructions" means the model is asked to follow them; nothing enforces it.

- On a terminal it asks `Apply? [y/N]`. `--yes` applies without asking (scripts, CI). With no terminal and no
  `--yes` it only prints the plan.
- `tokenlite setup --undo` (same plan and question) removes exactly what setup added: its sections, the hook, the deny
  rules it added, and files it created. Files come back byte for byte if you did not edit them since. What setup added
  is recorded in `.tokenlite/setup.json`; commit it if teammates may want to undo too.

## Commands

| Command | What it does | Typical saving |
|---|---|---|
| `tokenlite init` | One-time per project: tells Claude Code, Cursor, Copilot and Aider to skip `node_modules`, build output and lockfiles, and to answer with small diffs instead of whole files | every request |
| `tokenlite setup [--yes] [--undo]` | One command per project: finds your stack, commands and AI tools, and sets each tool up (see above) | every request |
| `tokenlite run -- <cmd...>` | Runs the command (no shell), prints only the part of its output that matters, and exits with the command's own exit code (127 if not found) | 80–98% |
| `npm test 2>&1 \| tokenlite trim` | Shrinks a build/test log to the errors that matter; groups the same error repeated across files (`40× TS2304 … (40 files)`); always keeps the test summary | 80–98% |
| `tokenlite map [folder]` | One-page map of files, classes, functions and Angular components/services, so the AI need not open every file | 95–99% |
| `tokenlite pack <paths> [--budget=8000] [--focus=names \| --focus-from=task.md]` | Bundles just the files a task needs, comments stripped; files over budget appear as outlines. With `--focus`, a Python/TS/JS file over budget keeps the functions that name or mention those words (and what they call) whole, the rest as one-line signatures, instead of only its start; `--focus-from` takes them from a task text (`backticked`, snake_case, camelCase and module.name names; plain words only match function names) | 50–90% |
| `tokenlite diff [--all] [--base=main]` | Compact git diff: no lockfiles, build output, minified files or whitespace-only changes | depends on the change |
| `tokenlite count [paths]` | How many tokens these files would cost an AI | – |
| `npm audit --json \| tokenlite audit` | Vulnerable packages in three groups: safe fixes (`npm audit fix`), major upgrades that may break the app (grouped by the upgrade that fixes them), and no fix yet | 90–97% |
| `tokenlite sonar issues.json [--min=critical]` | SonarQube/SonarCloud issues grouped by rule, worst first, with file:line places | 90%+ |
| `tokenlite stats` | Tokens saved in the last 7 days | – |
| `tokenlite doctor` | Checks every part works on this machine (and is not blocked) | – |
| `tokenlite init --auto` | `init`, plus the Claude Code hook in `.claude/settings.json` (merged, never duplicated) | every test/build run |
| `tokenlite hook` | Used by Claude Code, not by you: see below | – |
| `tokenlite askpass` | Used by sudo, git and ssh, not by you: see below | – |

Savings measured on real projects; yours will vary. `tokenlite stats` shows your own numbers.

### Fixing npm audit and Sonar issues without breaking the app

    npm audit --json | npx tokenlite audit > audit.md
    curl -s -u "$SONAR_TOKEN:" "https://sonar.example.com/api/issues/search?componentKeys=my-project&resolved=false&ps=500" > issues.json
    npx tokenlite sonar issues.json > sonar.md

Give `audit.md` or `sonar.md` to your AI. `tokenlite init` also tells it the safety rules: smallest change, same
behaviour, UI and APIs; never `npm audit fix --force`; major upgrades one package at a time; run unit tests, lint, build and e2e tests
after each fix, including the e2e tests. tokenlite itself never connects anywhere: npm and curl fetch the data, with your own credentials.

### The Claude Code hook

`tokenlite setup` (or `tokenlite init --auto`) adds this to the project's `.claude/settings.json`:

    "hooks": { "PreToolUse": [ { "matcher": "Bash",
      "hooks": [ { "type": "command", "command": "tokenlite hook", "timeout": 10, "onFailure": "continue" } ] } ] }

Before Claude runs a Bash command, `tokenlite hook` looks at it. A plain test, build, lint or audit command
(`npm test`, `npx jest`, `pytest`, `python -m unittest`, `go test`, `cargo test`, `mvn test`, `ng build`, `tsc`,
`eslint`, `ruff check`, `npm audit`, …) becomes `tokenlite run -- <the same command>`, so Claude reads the trimmed
log. Anything else is left exactly as it is: pipes, redirects, `&&`, `;`, subshells, variables, quotes, globs,
`--json` output, watch mode, background commands, and commands already run through tokenlite.

- It never approves anything: it changes the command and returns no permission decision, so your normal permission
  rules and prompts still apply. Because Claude Code checks rules against the changed command, an allow rule such as
  `Bash(npm test)` no longer matches `tokenlite run -- npm test`, and you may be asked once more. If you want no
  prompt, add an exact rule such as `Bash(tokenlite run -- npm test)`. Avoid `Bash(tokenlite run *)`: it would allow
  any command.
- If any Bash deny or ask rule in your Claude Code settings could apply to the program (for example
  `Bash(npm publish *)` for any `npm` command), the hook leaves the command alone, so those rules keep working.
- It fails open: if it is not installed, crashes or gets odd input, it prints nothing and Claude Code carries on as usual.
- Hook command: `tokenlite hook` when `tokenlite` is on PATH (`npm i -g`, `pip install`, `pipx install`). If it is only
  a project dev dependency, setup writes `npx --no tokenlite hook --via=npx` instead (`--no` stops npx from
  downloading anything). `pipx run tokenlite setup` leaves nothing on PATH: setup then says so, and the hook is skipped
  harmlessly until you install tokenlite.

### Passwords: `tokenlite run` and `tokenlite askpass`

When an AI tool runs `tokenlite run -- <cmd>` (no terminal), tokenlite sets `SUDO_ASKPASS`, `GIT_ASKPASS` and
`SSH_ASKPASS` (plus `SSH_ASKPASS_REQUIRE=force`) to a small launcher for `tokenlite askpass`, unless you already set
them yourself. When the command needs a password, **you** get the operating system's password dialog (macOS dialog,
Windows credential prompt, zenity/kdialog/systemd-ask-password on Linux) showing the program's prompt and the exact
command, so you can refuse. The answer goes straight from the dialog to the program through a pipe, once. tokenlite
never writes it anywhere: no file, cache, log or stats entry. The launcher (`~/.tokenlite/askpass-node` or
`askpass-python`) holds only the paths to Node/Python and tokenlite, never a secret.

- When you run `tokenlite run` yourself in a terminal, nothing is set: sudo, ssh and git ask on the terminal as usual
  (they prompt on `/dev/tty`, which the output trimming does not capture). Tools that prompt on normal output, such as
  `npm login`, should be run without tokenlite.
- sudo uses the dialog only with `sudo -A` (or when it has no terminal). The hook never adds `-A` and never touches
  sudo commands.
- This keeps the password away from the AI. It does not make a command safe: a command that prints or misuses the
  password still can. Read the command in the dialog before you answer.
- Tests use a fake dialog (`TOKENLITE_ASKPASS_BACKEND=fake`), honoured only together with `TOKENLITE_TEST=1`, and it
  always says so on stderr. Never set these outside tests.

### Auto-compact

Claude Code's PreCompact hook can add instructions to the compaction summary, but tokenlite has nothing useful to add
there yet, so it does not install one.

## For IT and security teams

- No network access at all, no dependencies, no downloads after install.
- No background service, no open ports, no admin rights. It writes only to `~/.tokenlite`, plus the project files `tokenlite init` or `tokenlite setup` list when you run them.
- `tokenlite run` runs only the command you (or your AI tool) give it, without a shell. The Claude Code hook only rewrites plain commands to go through `tokenlite run`, and never approves anything.
- Usage stats stay in `~/.tokenlite/stats.jsonl` on the machine.
- Releases are built in public GitHub Actions with npm provenance and PyPI trusted publishing.

## Roadmap

- Next: specialists that do small tasks on their own, checked by your tests, and ask your paid AI only when stuck (Python first, then Angular).
- Later: more languages.
