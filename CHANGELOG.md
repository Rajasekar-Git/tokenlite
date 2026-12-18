# Changelog

## 0.2.0 (Node)
- New: `init`, `map`, `pack`, `diff`, `count`. None needs the model.
- `trim` groups the same error repeated across files and always keeps test summary lines.
- `doctor` treats the model as optional: a blocked model download is reported as SKIP with a clear note, not a failure.

## 0.1.0
- First release: `trim`, `stats`, `doctor`; optional local model with `setup`, `ask`, `commit-msg` (Node).
