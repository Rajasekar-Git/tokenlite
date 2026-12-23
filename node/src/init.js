// One-time project setup: tells AI tools what to skip and to answer briefly. Safe to run again: it only
// replaces its own marked block and never removes anything else.
import fs from 'node:fs';
import path from 'node:path';

export const IGNORE = ['node_modules/', 'dist/', 'build/', 'out/', '.angular/', 'coverage/', '__pycache__/', '.venv/', 'venv/',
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

export const START = 'tokenlite:start', END = 'tokenlite:end';
export const markers = (comment) => comment === '#' ? [`# ${START}`, `# ${END}`] : [`<!-- ${START} -->`, `<!-- ${END} -->`];
export const readOrNull = (file) => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;

export function upsertBlock(file, body, { comment, prefix = '' }) {
  const [open, close] = markers(comment);
  const block = `${open}\n${body}\n${close}`;
  const old = readOrNull(file);
  let next;
  if (old == null) next = prefix + block + '\n';
  else if (old.includes(open) && old.includes(close)) next = old.replace(new RegExp(`${escape(open)}[\\s\\S]*?${escape(close)}`), () => block);
  else next = old.replace(/\s*$/, '\n\n') + block + '\n';
  return { file, old, next, changed: next !== old };
}
export const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const DENY = ['node_modules/**', 'dist/**', 'build/**', 'coverage/**', '.angular/**', '**/package-lock.json', '**/yarn.lock', '**/*.min.js', '**/*.map']
  .map((p) => `Read(./${p})`);
const HOOK_CMD = /^(npx --no )?tokenlite hook\b/;
export const hookEntry = (via) => ({ type: 'command', command: via === 'npx' ? 'npx --no tokenlite hook --via=npx' : 'tokenlite hook', timeout: 10, onFailure: 'continue' });
export const isOurHook = (h) => !!h && typeof h === 'object' && typeof h.command === 'string' && HOOK_CMD.test(h.command);

// Adds (or updates in place) the PreToolUse hook for Bash. Returns { added, note } and changes json.
// Settings it does not understand are left alone: never overwrite a user's own hooks.
export function mergeHook(json, entry) {
  if (json.hooks !== undefined && (typeof json.hooks !== 'object' || json.hooks === null || Array.isArray(json.hooks))) return { added: false, note: 'hooks is not an object, hook not added' };
  json.hooks ??= {};
  if (json.hooks.PreToolUse !== undefined && !Array.isArray(json.hooks.PreToolUse)) return { added: false, note: 'hooks.PreToolUse is not a list, hook not added' };
  json.hooks.PreToolUse ??= [];
  for (const g of json.hooks.PreToolUse) {
    const list = g && Array.isArray(g.hooks) ? g.hooks : [];
    const i = list.findIndex(isOurHook);
    if (i >= 0) { list[i] = { ...list[i], ...entry }; return { added: false }; }
  }
  json.hooks.PreToolUse.push({ matcher: 'Bash', hooks: [entry] });
  return { added: true };
}

// Removes only tokenlite's hook handlers, then any group, list or object that became empty because of that.
export function removeHook(json) {
  const pre = json?.hooks?.PreToolUse;
  if (!Array.isArray(pre)) return false;
  let removed = false;
  json.hooks.PreToolUse = pre.filter((g) => {
    if (!g || !Array.isArray(g.hooks) || !g.hooks.some(isOurHook)) return true;
    g.hooks = g.hooks.filter((h) => !isOurHook(h));
    removed = true;
    return g.hooks.length > 0;
  });
  if (!json.hooks.PreToolUse.length) delete json.hooks.PreToolUse;
  if (!Object.keys(json.hooks).length) delete json.hooks;
  return removed;
}

export function claudeSettings(file, { hook = null, deny = true } = {}) {
  const old = readOrNull(file);
  let json = {};
  if (old) { try { json = JSON.parse(old); } catch { return { file, old, next: old, changed: false, note: 'not valid JSON, left alone' }; } }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { file, old, next: old, changed: false, note: 'not a JSON object, left alone' };
  const added = [];
  if (deny) {
    json.permissions ??= {};
    const have = new Set(json.permissions.deny || []);
    for (const d of DENY) if (!have.has(d)) { have.add(d); added.push(d); }
    json.permissions.deny = [...have];
  }
  let res = { added: false };
  if (hook) res = mergeHook(json, hook);
  const next = JSON.stringify(json, null, 2) + '\n';
  return { file, old, next, changed: next !== old, denyAdded: added, hookAdded: res.added, note: res.note };
}

export function plan(root = process.cwd(), { auto = false, via = '' } = {}) {
  const p = (f) => path.join(root, f);
  return [
    upsertBlock(p('.cursorignore'), IGNORE.join('\n'), { comment: '#' }),
    upsertBlock(p('.aiderignore'), IGNORE.join('\n'), { comment: '#' }),
    claudeSettings(p('.claude/settings.json'), { hook: auto ? hookEntry(via) : null }),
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
