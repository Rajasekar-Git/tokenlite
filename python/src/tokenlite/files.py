"""Finds the project's source files: git's own list when in a repo (respects .gitignore), else a careful walk."""
import os
import re
import subprocess

SKIP_DIRS = {"node_modules", "dist", "build", "out", ".angular", ".next", ".nuxt", "coverage", ".git",
             "__pycache__", ".venv", "venv", "env", ".tox", ".mypy_cache", ".pytest_cache", ".ruff_cache", ".idea", ".vscode", "target", "vendor", ".cache"}
SKIP_FILE = re.compile(r"(^|/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Pipfile\.lock|uv\.lock|composer\.lock|Cargo\.lock)$"
                       r"|\.(min\.(js|css)|map|lock|png|jpe?g|gif|webp|ico|svg|pdf|zip|gz|tgz|woff2?|ttf|eot|mp[34]|mov|exe|dll|so|dylib|pyc|bin|gguf|onnx|db|sqlite)$", re.I)
CODE = re.compile(r"\.(ts|tsx|js|jsx|mjs|cjs|py|html|scss|css|json|ya?ml|md|java|go|rs|rb|php|cs|kt|swift|sql|sh)$", re.I)


def norm(p):
    return p.replace(os.sep, "/")


def _walk(d, root, out):
    try:
        entries = list(os.scandir(d))
    except OSError:
        return
    for e in entries:
        is_dir = e.is_dir(follow_symlinks=False)
        if e.name.startswith(".") and e.name != ".github" and is_dir:
            continue
        if is_dir:
            if e.name not in SKIP_DIRS:
                _walk(e.path, root, out)
        elif e.is_file(follow_symlinks=False):
            out.append(norm(os.path.relpath(e.path, root)))


def list_files(targets=(".",), root=None):
    """Project-relative paths under `targets` (files or folders), skipping generated, vendored and binary files."""
    root = root or os.getcwd()
    try:
        r = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard"], cwd=root,
                           stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True)
        files = [f for f in r.stdout.decode("utf-8", "replace").split("\n") if f]
    except (OSError, subprocess.CalledProcessError):   # git missing, or not a git repo
        files = []
        _walk(root, root, files)
    want = ["" if w == "." else w for w in (norm(os.path.relpath(os.path.abspath(os.path.join(root, t)), root)) for t in targets)]
    return sorted(f for f in files
                  if not SKIP_FILE.search(f) and not any(p in SKIP_DIRS for p in f.split("/"))
                  and any(not w or f == w or f.startswith(w + "/") for w in want))


def read_text(file, root=None):
    try:
        with open(os.path.join(root or os.getcwd(), file), "rb") as fh:
            buf = fh.read()
    except OSError:
        return None
    if len(buf) > 2e6 or b"\0" in buf[:8000]:          # huge or binary
        return None
    return buf.decode("utf-8", "replace")
