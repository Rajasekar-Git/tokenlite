// One-time project setup: tells AI tools what to skip and to answer briefly. Safe to run again: it only
// replaces its own marked block and never removes anything else.
import fs from 'node:fs';
import path from 'node:path';

const IGNORE = ['node_modules/', 'dist/', 'build/', 'out/', '.angular/', 'coverage/', '__pycache__/', '.venv/', 'venv/',
  '*.min.js', '*.min.css', '*.map', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'poetry.lock', 'uv.lock', '*.log'];

export const RULES = `## Saving tokens (tokenlite)
- Answer with the smallest change: show diffs or the edited lines only. Never reprint unchanged code or whole files.
- Keep explanations short unless asked for detail.
- To find where things are, run \`npx tokenlite map\` (or \`npx tokenlite map src/app/feature\`) before opening many files.
- Pipe long build or test output through \`npx tokenlite trim\`, for example \`npm test 2>&1 | npx tokenlite trim\`.
- For review or commit messages, use \`npx tokenlite diff\` instead of the raw git diff.
- Do not read node_modules, dist, build, coverage, lockfiles or minified files.
- Fixing npm audit or Sonar issues: start from \`npm audit --json | npx tokenlite audit\` or \`npx tokenlite sonar issues.json\`.
  Make the smallest change that keeps behaviour, UI and APIs the same. Never run \`npm audit fix --force\`; do major
  upgrades one package at a time. After each fix run the unit tests, lint, build and the e2e tests; stop if anything fails.
- A change is done only when the unit tests and the e2e tests (Playwright, Cypress or the project's own) pass.
- Follow the project's lint rules and style, and the framework's official best practices (Angular style guide, PEP 8, OWASP for security). Do not use deprecated APIs.
- Before adding or upgrading a package, check its latest stable version, changelog and deprecation notices; prefer maintained, widely used packages and keep versions pinned in the lockfile.`;

const START = 'tokenlite:start', END = 'tokenlite:end';

function upsertBlock(file, body, { comment }) {
  const open = comment === '#' ? `# ${START}` : `<!-- ${START} -->`;
  const close = comment === '#' ? `# ${END}` : `<!-- ${END} -->`;
  const block = `${open}\n${body}\n${close}`;
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  let next;
  if (old == null) next = block + '\n';
  else if (old.includes(open) && old.includes(close)) next = old.replace(new RegExp(`${escape(open)}[\\s\\S]*?${escape(close)}`), block);
  else next = old.replace(/\s*$/, '\n\n') + block + '\n';
  return { file, old, next, changed: next !== old };
}
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function claudeSettings(file) {
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  let json = {};
  if (old) { try { json = JSON.parse(old); } catch { return { file, old, next: old, changed: false, note: 'not valid JSON, left alone' }; } }
  json.permissions ??= {};
  const deny = new Set(json.permissions.deny || []);
  for (const p of ['node_modules/**', 'dist/**', 'build/**', 'coverage/**', '.angular/**', '**/package-lock.json', '**/yarn.lock', '**/*.min.js', '**/*.map'])
    deny.add(`Read(./${p})`);
  json.permissions.deny = [...deny];
  const next = JSON.stringify(json, null, 2) + '\n';
  return { file, old, next, changed: next !== old };
}

export function plan(root = process.cwd()) {
  const p = (f) => path.join(root, f);
  return [
    upsertBlock(p('.cursorignore'), IGNORE.join('\n'), { comment: '#' }),
    upsertBlock(p('.aiderignore'), IGNORE.join('\n'), { comment: '#' }),
    claudeSettings(p('.claude/settings.json')),
    upsertBlock(p('CLAUDE.md'), RULES, { comment: 'html' }),
    upsertBlock(p('AGENTS.md'), RULES, { comment: 'html' }),
    upsertBlock(p('.github/copilot-instructions.md'), RULES, { comment: 'html' }),
  ];
}

export function apply(steps) {
  for (const s of steps) {
    if (!s.changed) continue;
    fs.mkdirSync(path.dirname(s.file), { recursive: true });
    fs.writeFileSync(s.file, s.next);
  }
}
