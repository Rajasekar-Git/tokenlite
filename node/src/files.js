// Finds the project's source files: git's own list when in a repo (respects .gitignore), else a careful walk.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', '.angular', '.next', '.nuxt', 'coverage', '.git',
  '__pycache__', '.venv', 'venv', 'env', '.tox', '.mypy_cache', '.pytest_cache', '.ruff_cache', '.idea', '.vscode', 'target', 'vendor', '.cache']);
export const SKIP_FILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Pipfile\.lock|uv\.lock|composer\.lock|Cargo\.lock)$|\.(min\.(js|css)|map|lock|png|jpe?g|gif|webp|ico|svg|pdf|zip|gz|tgz|woff2?|ttf|eot|mp[34]|mov|exe|dll|so|dylib|pyc|bin|gguf|onnx|db|sqlite)$/i;
export const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py|html|scss|css|json|ya?ml|md|java|go|rs|rb|php|cs|kt|swift|sql|sh)$/i;

const norm = (p) => p.split(path.sep).join('/');

function walk(dir, root, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith('.') && e.name !== '.github') { if (e.isDirectory()) continue; }
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(full, root, out); }
    else if (e.isFile()) out.push(norm(path.relative(root, full)));
  }
}

// Returns project-relative paths under `targets` (files or folders), skipping generated, vendored and binary files.
export function listFiles(targets = ['.'], root = process.cwd()) {
  let all = null;
  try {
    all = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64e6 })
      .split('\n').filter(Boolean);
  } catch { /* not a git repo */ }
  if (!all) { all = []; walk(root, root, all); }
  const want = targets.map((t) => norm(path.relative(root, path.resolve(root, t))).replace(/^\.$/, ''));
  return all.filter((f) => {
    if (SKIP_FILE.test(f) || f.split('/').some((p) => SKIP_DIRS.has(p))) return false;
    return want.some((w) => !w || f === w || f.startsWith(w + '/'));
  }).sort();
}

export function readText(file, root = process.cwd()) {
  try {
    const buf = fs.readFileSync(path.join(root, file));
    if (buf.length > 2e6 || buf.subarray(0, 8000).includes(0)) return null;   // huge or binary
    return buf.toString('utf8');
  } catch { return null; }
}
