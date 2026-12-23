# tokenlite: notes for IT and security teams

tokenlite is a small open-source command-line helper (Apache-2.0) that reduces how much text developers send to the
AI tools they already use. It runs entirely on the developer's machine.

## What it does
- Reads files in the current project and text piped into it (build or test output).
- Prints a shorter version: errors without noise, a map of file and function names, a compact git diff.
- Optionally (`tokenlite init`) writes a few project files that tell AI tools what to skip and to answer briefly:
  `.cursorignore`, `.aiderignore`, `.claude/settings.json`, `CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`.
  `tokenlite init --dry-run` shows the changes without writing anything.
- Optionally (`tokenlite setup`) writes the same kind of rules for the AI tools it finds in the project, after showing
  the plan and asking. `tokenlite setup --undo` removes them. `tokenlite setup` and `tokenlite init --auto` also add a
  Claude Code PreToolUse hook (`tokenlite hook`) to `.claude/settings.json`.
- `tokenlite run -- <cmd>` runs the given command (no shell) and prints its output trimmed. The hook only rewrites
  plain test/build/lint commands to go through it; it never approves a command, so the user's permission rules and
  prompts still apply, and it leaves alone any command a deny/ask rule could concern.
- When `tokenlite run` has no terminal, it points `SUDO_ASKPASS`/`GIT_ASKPASS`/`SSH_ASKPASS` at `tokenlite askpass`
  (unless already set), which shows an OS password dialog naming the command. The password goes from the dialog to
  the program through a pipe and is never written anywhere. The launcher file in `~/.tokenlite` holds only paths.
  This keeps passwords away from the AI; it does not make a harmful command safe.

## What it does not do
- **No network access** in any command. It never connects anywhere.
- **No model and no downloads.** `npm i tokenlite` / `pip install tokenlite` is the whole install.
- **No telemetry, analytics, accounts or license checks.** Usage counts stay in `~/.tokenlite/stats.jsonl`.
- **No AI service calls.** It never sends code or prompts to any AI provider and never handles API keys.
- **No background service, open ports, admin rights, registry or system changes.**
- **No code execution** of project files on its own. It reads text; it runs `git` (for `diff`), and `tokenlite run`
  runs exactly the command it is given. `tokenlite askpass` starts the OS password dialog (osascript, PowerShell,
  zenity, kdialog or systemd-ask-password).

## Supply chain
- Source: https://github.com/Rajasekar-Git/tokenlite
- Releases are built and tested by public GitHub Actions on Windows, macOS and Linux, then published with npm
  provenance (a signed record linking each version to its source commit) and PyPI trusted publishing. No long-lived
  publishing tokens exist.
- npm releases are staged and need the maintainer's two-factor approval before they go live.
- No runtime dependencies in either package (Node or Python).

## Reporting a vulnerability
Open a private security advisory on the GitHub repository (Security tab, "Report a vulnerability").
