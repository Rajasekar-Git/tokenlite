# Changelog

## 0.4.0 (Node and Python)
- `pack --focus=<names or words>`: when a Python or TypeScript/JavaScript file is over its share of the budget, keep
  its imports/module header, every function, method or class whose name matches or whose body mentions a focus word
  whole (plus the same-file functions they call, if there is room), and show the rest as one-line signatures in
  their place (`# … 12 outlined (not focused) …`), instead of only the start of the file. Python functions holding
  several functions (`def register(app):` with route handlers inside) are split like classes. If nothing matches,
  the head cut stays and the header line says so. Other files keep the head cut. Without `--focus` the output is
  unchanged.
- `pack --focus-from=task.md`: focus words taken from a task text: `backticked` names, snake_case and camelCase
  words, and the name in `module.name` (these match names and bodies, like `--focus`); plus the text's plain words
  of 4+ letters (common words left out), which match names only: "week" keeps `week()`, `week_sheet`, `weekSheet`.

## 0.3.1 (Node and Python)
- `init` rules: follow lint, style and official framework best practices (no deprecated APIs); check the latest
  stable version, changelog and deprecations before adding or upgrading a package.
- New `audit`: short `npm audit --json` report, split into safe fixes, major upgrades (grouped by the upgrade that
  fixes them) and no fix yet. 97% smaller on a real Angular 14 project.
- New `sonar`: SonarQube/SonarCloud issues grouped by rule, worst first (`--min=critical`).
- `init` adds safety rules for these fixes: same behaviour, no `npm audit fix --force`; unit tests, lint, build and
  e2e tests after each fix. A change counts as done only when unit and e2e tests pass.

## 0.3.0 (Node and Python)
- Plain install only: no model, no optional engine, no network access, no runtime dependencies. Removed `setup`, `ask`
  and `commit-msg` (they needed a model download that many company networks block).
- Python catches up with Node: `map`, `pack`, `diff`, `count`, `init`, same flags and the same output.
- `trim`: short logs without errors keep their last lines; piped non-English text no longer garbles.
- `map`: says when the files are already small instead of showing a bigger "map".
- `doctor`: checks Node/Python, trimming and git only.

## 0.2.3 (Node)
- `map`: output grouped by folder; test, spec, config and empty files are hidden (with a note); clearer advice when over the limit.
- `trim`: keeps Jest/Karma failures (✕, ●, Expected/Received), drops build progress lines, cleaner messages in the repeated-errors summary.
- Quality benchmarks on realistic Angular, Jest, pytest and ESLint logs (81-95% smaller, key lines kept).
- `SECURITY.md`: what tokenlite does and doesn't do, for IT teams.

## 0.2.2 (Node) / 0.1.1 (Python)
- `map`: suggests real folders when the one you name has no code.
- `count`: totals by folder, then the biggest files.
- `diff`: long blocks of removed lines shrink to the first 3 plus a count.
- `init`: short relative paths on Windows.
- Python `doctor`: the optional engine and a blocked model download show as SKIP, not FAIL.

## 0.2.1 (Node)
- `pack`: when the first file alone is over the budget, include its start (and say how to get all of it) instead of nothing.

## 0.2.0 (Node)
- New: `init`, `map`, `pack`, `diff`, `count`. None needs the model.
- `trim` groups the same error repeated across files and always keeps test summary lines.
- `doctor` treats the model as optional: a blocked model download is reported as SKIP with a clear note, not a failure.

## 0.1.0
- First release: `trim`, `stats`, `doctor`; optional local model with `setup`, `ask`, `commit-msg` (Node).
