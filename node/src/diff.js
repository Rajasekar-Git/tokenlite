// A compact git diff for AI review or commit messages: no lockfiles, build output, minified files or whitespace-only changes.
import { execFileSync } from 'node:child_process';
import { estimateTokens } from './trim.js';

const EXCLUDE = ['*package-lock.json', '*yarn.lock', '*pnpm-lock.yaml', '*poetry.lock', '*Pipfile.lock', '*uv.lock',
  '*.min.js', '*.min.css', '*.map', 'dist/*', 'build/*', 'coverage/*', '*.snap', '*.svg', '*.png', '*.jpg'];

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 128e6, stdio: ['ignore', 'pipe', 'pipe'] });

export function compactDiff({ staged = true, base = null, cwd = process.cwd() } = {}) {
  const range = base ? [base] : staged ? ['--staged'] : [];
  const full = git(['diff', ...range], cwd);
  const names = git(['diff', '--name-only', ...range], cwd).split('\n').filter(Boolean);
  const spec = ['--', '.', ...EXCLUDE.map((p) => `:(exclude,glob)**/${p}`), ...EXCLUDE.map((p) => `:(exclude,glob)${p}`)];
  const kept = git(['diff', '-w', '--ignore-blank-lines', '-U2', '--no-color', ...range, ...spec], cwd);
  const keptNames = new Set(git(['diff', '-w', '--ignore-blank-lines', '--name-only', ...range, ...spec], cwd).split('\n').filter(Boolean));
  const dropped = names.filter((n) => !keptNames.has(n));
  let text = collapseRemovals(kept.replace(/^index [0-9a-f]+\.\.[0-9a-f]+.*\n/gm, ''));
  if (dropped.length) text += `\n# also changed, left out (lockfile, generated or whitespace only): ${dropped.join(', ')}\n`;
  return { text: text.trim(), before: estimateTokens(full), after: estimateTokens(text), files: names.length, dropped: dropped.length };
}

// Long runs of removed lines matter less than what replaces them: keep the first few and count the rest.
export function collapseRemovals(diff, keep = 3, min = 8) {
  const out = [], lines = diff.split('\n');
  for (let i = 0; i < lines.length;) {
    if (lines[i].startsWith('-') && !lines[i].startsWith('---')) {
      let j = i;
      while (j < lines.length && lines[j].startsWith('-') && !lines[j].startsWith('---')) j++;
      const run = lines.slice(i, j);
      if (run.length >= min) out.push(...run.slice(0, keep), `-  ... (${run.length - keep} more removed lines)`);
      else out.push(...run);
      i = j;
    } else out.push(lines[i++]);
  }
  return out.join('\n');
}
