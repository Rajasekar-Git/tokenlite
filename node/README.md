# tokenlite

A free, local helper for developers. It does the cheap work on your own machine so your paid AI
(Claude, Copilot, ChatGPT…) uses fewer tokens.

- **Runs only on your machine.** No server, no account, no telemetry. Your code and your AI keys never leave it.
- **Installs like any library.** `npm i -g tokenlite` or `pip install tokenlite`. No admin rights, no extra apps.
- **Open source**, Apache-2.0.

## What v0.1 does

| Command | What it does | Needs the model? |
|---|---|---|
| `tokenlite doctor` | Checks every part works on this machine (and is not blocked) | no |
| `npm test 2>&1 \| tokenlite trim` | Shrinks a build/test log to the errors and their context before you paste it to an AI | no |
| `tokenlite stats` | Tokens saved in the last 7 days | no |
| `tokenlite setup` | Downloads the small local model once (Node) | – |
| `tokenlite ask "..."` | Asks the local model, free and offline (Node) | yes |
| `tokenlite commit-msg` | Writes a commit message for your staged changes, locally (Node) | yes |

## The local model

v0.1 uses **Qwen2.5-Coder-0.5B-Instruct** (Q4_K_M, 491 MB, Apache-2.0), pinned to one exact file and
checked with SHA-256 before use. It is downloaded once from huggingface.co by `tokenlite setup` and then works offline.
The Node engine is [node-llama-cpp](https://github.com/withcatai/node-llama-cpp), installed from npm with
prebuilt binaries (Metal, CUDA, Vulkan or CPU). In Python the model is optional in v0.1:
`pip install "tokenlite[local]"`.

## For IT and security teams

- No network access except the one pinned model download, and `doctor`'s reachability check.
- No background service, no open ports, no admin rights, nothing written outside `~/.tokenlite`.
- Usage stats stay in `~/.tokenlite/stats.jsonl` on the machine.
- Releases are built in public GitHub Actions with npm provenance and PyPI trusted publishing.

## Roadmap

- v0.2: Python specialist that does small tasks on its own, checked by your tests, and asks your paid AI only when stuck.
- v0.3: Angular specialist.
- Later: more languages, and a local engine for Python with no compiler needed.
