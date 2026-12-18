# tokenlite: notes for IT and security teams

tokenlite is a small open-source command-line helper (Apache-2.0) that reduces how much text developers send to the
AI tools they already use. It runs entirely on the developer's machine.

## What it does
- Reads files in the current project and text piped into it (build or test output).
- Prints a shorter version: errors without noise, a map of file and function names, a compact git diff.
- Optionally (`tokenlite init`) writes a few project files that tell AI tools what to skip and to answer briefly:
  `.cursorignore`, `.aiderignore`, `.claude/settings.json`, `CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`.
  `tokenlite init --dry-run` shows the changes without writing anything.

## What it does not do
- **No network access** in any command except two optional ones: `tokenlite setup` downloads one model file, and
  `tokenlite doctor` checks whether that file is reachable (a single HTTPS HEAD request). Nothing else connects anywhere.
- **No telemetry, analytics, accounts or license checks.** Usage counts stay in `~/.tokenlite/stats.jsonl`.
- **No AI service calls.** It never sends code or prompts to any AI provider and never handles API keys.
- **No background service, open ports, admin rights, registry or system changes.**
- **No code execution** of project files. It reads text; it runs only `git` (for `diff`) when asked.

## The optional local model
- One file: Qwen2.5-Coder-0.5B-Instruct, Q4_K_M, 491 MB, Apache-2.0, from
  `huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF`, pinned to revision `ebb2015119c907b064c512bf053e945850b5875f`.
- SHA-256 `1d9614638d18024d0fbb36575a15f1302a3adf044df10345688ec4f6e1c4ff32`. The file is checked before use and
  deleted if it does not match.
- Runs in-process through `node-llama-cpp` (an optional npm dependency with prebuilt binaries). If your policy does not
  allow local models, do not allow the download: every other command works without it.

## Supply chain
- Source: https://github.com/Rajasekar-Git/tokenlite
- Releases are built and tested by public GitHub Actions on Windows, macOS and Linux, then published with npm
  provenance (a signed record linking each version to its source commit) and PyPI trusted publishing. No long-lived
  publishing tokens exist.
- npm releases are staged and need the maintainer's two-factor approval before they go live.
- The Node core has no required runtime dependencies; the Python package has none at all.

## Reporting a vulnerability
Open a private security advisory on the GitHub repository (Security tab, "Report a vulnerability").
