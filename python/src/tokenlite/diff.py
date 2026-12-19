"""A compact git diff for AI review or commit messages: no lockfiles, build output, minified files or whitespace-only changes."""
import os
import re
import subprocess

from .trim import estimate_tokens

EXCLUDE = ["*package-lock.json", "*yarn.lock", "*pnpm-lock.yaml", "*poetry.lock", "*Pipfile.lock", "*uv.lock",
           "*.min.js", "*.min.css", "*.map", "dist/*", "build/*", "coverage/*", "*.snap", "*.svg", "*.png", "*.jpg"]


def git(args, cwd):
    r = subprocess.run(["git", *args], cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if r.returncode:
        raise RuntimeError(f"Command failed: git {' '.join(args)}\n{r.stderr.decode('utf-8', 'replace')}")
    return r.stdout.decode("utf-8", "replace")


def compact_diff(staged=True, base=None, cwd=None):
    cwd = cwd or os.getcwd()
    rng = [base] if base else ["--staged"] if staged else []
    full = git(["diff", *rng], cwd)
    names = [n for n in git(["diff", "--name-only", *rng], cwd).split("\n") if n]
    spec = ["--", ".", *(f":(exclude,glob)**/{p}" for p in EXCLUDE), *(f":(exclude,glob){p}" for p in EXCLUDE)]
    kept = git(["diff", "-w", "--ignore-blank-lines", "-U2", "--no-color", *rng, *spec], cwd)
    kept_names = {n for n in git(["diff", "-w", "--ignore-blank-lines", "--name-only", *rng, *spec], cwd).split("\n") if n}
    dropped = [n for n in names if n not in kept_names]
    text = collapse_removals(re.sub(r"^index [0-9a-f]+\.\.[0-9a-f]+.*\n", "", kept, flags=re.M))
    if dropped:
        text += f"\n# also changed, left out (lockfile, generated or whitespace only): {', '.join(dropped)}\n"
    return {"text": text.strip(), "before": estimate_tokens(full), "after": estimate_tokens(text), "files": len(names), "dropped": len(dropped)}


def collapse_removals(diff, keep=3, min_run=8):
    """Long runs of removed lines matter less than what replaces them: keep the first few and count the rest."""
    out, lines, i = [], diff.split("\n"), 0
    removed = lambda l: l.startswith("-") and not l.startswith("---")
    while i < len(lines):
        if removed(lines[i]):
            j = i
            while j < len(lines) and removed(lines[j]):
                j += 1
            run = lines[i:j]
            out += run[:keep] + [f"-  ... ({len(run) - keep} more removed lines)"] if len(run) >= min_run else run
            i = j
        else:
            out.append(lines[i]); i += 1
    return "\n".join(out)
