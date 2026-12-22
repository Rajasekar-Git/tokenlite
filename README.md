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

## Commands

| Command | What it does | Typical saving |
|---|---|---|
| `tokenlite init` | One-time per project: tells Claude Code, Cursor, Copilot and Aider to skip `node_modules`, build output and lockfiles, and to answer with small diffs instead of whole files | every request |
| `npm test 2>&1 \| tokenlite trim` | Shrinks a build/test log to the errors that matter; groups the same error repeated across files (`40× TS2304 … (40 files)`); always keeps the test summary | 80–98% |
| `tokenlite map [folder]` | One-page map of files, classes, functions and Angular components/services, so the AI need not open every file | 95–99% |
| `tokenlite pack <paths> [--budget=8000] [--focus=names \| --focus-from=task.md]` | Bundles just the files a task needs, comments stripped; files over budget appear as outlines. With `--focus`, a Python/TS/JS file over budget keeps the functions that name or mention those words (and what they call) whole, the rest as one-line signatures, instead of only its start; `--focus-from` takes them from a task text (`backticked`, snake_case, camelCase and module.name names; plain words only match function names) | 50–90% |
| `tokenlite diff [--all] [--base=main]` | Compact git diff: no lockfiles, build output, minified files or whitespace-only changes | depends on the change |
| `tokenlite count [paths]` | How many tokens these files would cost an AI | – |
| `npm audit --json \| tokenlite audit` | Vulnerable packages in three groups: safe fixes (`npm audit fix`), major upgrades that may break the app (grouped by the upgrade that fixes them), and no fix yet | 90–97% |
| `tokenlite sonar issues.json [--min=critical]` | SonarQube/SonarCloud issues grouped by rule, worst first, with file:line places | 90%+ |
| `tokenlite stats` | Tokens saved in the last 7 days | – |
| `tokenlite doctor` | Checks every part works on this machine (and is not blocked) | – |

Savings measured on real projects; yours will vary. `tokenlite stats` shows your own numbers.

### Fixing npm audit and Sonar issues without breaking the app

    npm audit --json | npx tokenlite audit > audit.md
    curl -s -u "$SONAR_TOKEN:" "https://sonar.example.com/api/issues/search?componentKeys=my-project&resolved=false&ps=500" > issues.json
    npx tokenlite sonar issues.json > sonar.md

Give `audit.md` or `sonar.md` to your AI. `tokenlite init` also tells it the safety rules: smallest change, same
behaviour, UI and APIs; never `npm audit fix --force`; major upgrades one package at a time; run unit tests, lint, build and e2e tests
after each fix, including the e2e tests. tokenlite itself never connects anywhere: npm and curl fetch the data, with your own credentials.

## For IT and security teams

- No network access at all, no dependencies, no downloads after install.
- No background service, no open ports, no admin rights. It writes only to `~/.tokenlite`, plus the project files `tokenlite init` lists when you run it.
- Usage stats stay in `~/.tokenlite/stats.jsonl` on the machine.
- Releases are built in public GitHub Actions with npm provenance and PyPI trusted publishing.

## Roadmap

- Next: specialists that do small tasks on their own, checked by your tests, and ask your paid AI only when stuck (Python first, then Angular).
- Later: more languages.
