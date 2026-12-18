# tokenlite

A free, local helper for developers. It does the cheap work on your own machine so your paid AI
(Claude, Copilot, ChatGPT…) uses fewer tokens.

- **Runs only on your machine.** No server, no account, no telemetry. Your code and your AI keys never leave it.
- **Installs like any library.** `npm i -g tokenlite` or `pip install tokenlite`. No admin rights, no extra apps.
- **Open source**, Apache-2.0.

## Install

    npm i -g tokenlite          # for yourself, works in every project
    npm i -D tokenlite          # for a team: everyone gets the same version (CI: npm ci --omit=optional)
    npx tokenlite doctor        # try it without installing

## Commands (no model needed)

| Command | What it does | Typical saving |
|---|---|---|
| `tokenlite init` | One-time per project: tells Claude Code, Cursor, Copilot and Aider to skip `node_modules`, build output and lockfiles, and to answer with small diffs instead of whole files | every request |
| `npm test 2>&1 \| tokenlite trim` | Shrinks a build/test log to the errors that matter; groups the same error repeated across files (`40× TS2304 … (40 files)`); always keeps the test summary | 80–98% |
| `tokenlite map [folder]` | One-page map of files, classes, functions and Angular components/services, so the AI need not open every file | 95–99% |
| `tokenlite pack <paths> [--budget=8000]` | Bundles just the files a task needs, comments stripped; files over budget appear as outlines | 50–90% |
| `tokenlite diff [--all] [--base=main]` | Compact git diff: no lockfiles, build output, minified files or whitespace-only changes | depends on the change |
| `tokenlite count [paths]` | How many tokens these files would cost an AI | – |
| `tokenlite stats` | Tokens saved in the last 7 days | – |
| `tokenlite doctor` | Checks every part works on this machine (and is not blocked) | – |

Savings measured on real projects; yours will vary. `tokenlite stats` shows your own numbers.

## With the optional local model

| Command | What it does |
|---|---|
| `tokenlite setup` | Downloads the small local model once (491 MB, checksum-pinned) |
| `tokenlite ask "..."` | Asks the local model, free and offline |
| `tokenlite commit-msg` | Writes a commit message for your staged changes, locally |

## The local model

v0.1 uses **Qwen2.5-Coder-0.5B-Instruct** (Q4_K_M, 491 MB, Apache-2.0), pinned to one exact file and
checked with SHA-256 before use. It is downloaded once from huggingface.co by `tokenlite setup` and then works offline.
The Node engine is [node-llama-cpp](https://github.com/withcatai/node-llama-cpp), installed from npm with
prebuilt binaries (Metal, CUDA, Vulkan or CPU). In Python the model is optional in v0.1:
`pip install "tokenlite[local]"`.

## For IT and security teams

- No network access except the one pinned model download, and `doctor`'s reachability check.
- No background service, no open ports, no admin rights. It writes only to `~/.tokenlite`, plus the project files `tokenlite init` lists when you run it.
- Usage stats stay in `~/.tokenlite/stats.jsonl` on the machine.
- Releases are built in public GitHub Actions with npm provenance and PyPI trusted publishing.

## Python package

`pip install tokenlite` currently offers `trim`, `stats` and `doctor` (v0.1). The new commands come to Python once
the Node version has settled.

## Roadmap

- Next: specialists that do small tasks on their own, checked by your tests, and ask your paid AI only when stuck (Python first, then Angular).
- Later: more languages; Python package catches up with Node.
