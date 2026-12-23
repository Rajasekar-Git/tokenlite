// `tokenlite setup`: one command per project. Detects the stack and its real test/build/lint/audit commands, detects
// which AI tools the project uses, and writes tokenlite's rules for each of them inside marked sections; Claude Code
// also gets the PreToolUse hook. `--undo` removes exactly what setup added, using .tokenlite/setup.json.
// Same behaviour and output as python/src/tokenlite/setup.py.
import fs from 'node:fs';
import path from 'node:path';
import { RULES, upsertBlock, markers, readOrNull, escape, claudeSettings, hookEntry, removeHook } from './init.js';

const MANIFEST = '.tokenlite/setup.json';
const exists = (root, f) => fs.existsSync(path.join(root, f));
const isDir = (root, f) => { try { return fs.statSync(path.join(root, f)).isDirectory(); } catch { return false; } };
const read = (root, f) => readOrNull(path.join(root, f)) ?? '';
const obj = (x) => x && typeof x === 'object' && !Array.isArray(x) ? x : null;
const json = (root, f) => { try { return JSON.parse(read(root, f)); } catch { return null; } };

// ---------- the project: stack and exact commands ----------

export function detectProject(root) {
  const stack = [], cmds = { test: [], build: [], lint: [], audit: [] };
  const add = (k, c) => { if (!cmds[k].includes(c)) cmds[k].push(c); };
  const pkg = json(root, 'package.json');
  if (obj(pkg)) {
    const deps = { ...(obj(pkg.dependencies) || {}), ...(obj(pkg.devDependencies) || {}) };
    stack.push('Node.js');
    if (exists(root, 'tsconfig.json') || deps.typescript) stack.push('TypeScript');
    if (exists(root, 'angular.json') || deps['@angular/core']) stack.push('Angular');
    if (deps.react) stack.push('React');
    if (deps.vue) stack.push('Vue');
    const pm = exists(root, 'pnpm-lock.yaml') ? 'pnpm' : exists(root, 'yarn.lock') ? 'yarn' : exists(root, 'bun.lockb') || exists(root, 'bun.lock') ? 'bun' : 'npm';
    const scripts = obj(pkg.scripts) || {};
    const kinds = { test: 'test', e2e: 'test', build: 'build', lint: 'lint', typecheck: 'lint' };
    for (const [name, kind] of Object.entries(kinds)) {
      const body = scripts[name];
      if (typeof body !== 'string' || /no test specified/.test(body)) continue;
      let c = name === 'test' ? `${pm} test` : pm === 'npm' ? `npm run ${name}` : pm === 'yarn' ? `yarn ${name}` : `${pm} run ${name}`;
      if (/\bng (test|t)\b/.test(body) && !/--watch|--no-watch/.test(body)) c += pm === 'npm' || pm === 'bun' ? ' -- --watch=false' : ' --watch=false';
      add(kind, c);
    }
    if (exists(root, 'angular.json')) {
      if (!cmds.test.length) add('test', 'npx ng test --watch=false');
      if (!cmds.build.length) add('build', 'npx ng build');
    }
    if (pm === 'npm' || pm === 'pnpm') add('audit', `${pm} audit`);
  } else if (exists(root, 'angular.json')) {
    stack.push('Angular');
  }
  const pyFiles = ['pyproject.toml', 'setup.cfg', 'setup.py', 'tox.ini', 'pytest.ini', 'Pipfile',
    ...safeList(root).filter((f) => /^requirements.*\.txt$/.test(f)).sort()];
  if (pyFiles.some((f) => exists(root, f))) {
    const text = pyFiles.map((f) => read(root, f)).join('\n').toLowerCase();
    stack.push('Python');
    for (const [w, n] of [['django', 'Django'], ['fastapi', 'FastAPI'], ['flask', 'Flask']]) if (text.includes(w)) stack.push(n);
    const pre = exists(root, 'uv.lock') ? 'uv run ' : exists(root, 'poetry.lock') ? 'poetry run ' : '';
    if (text.includes('pytest') || exists(root, 'conftest.py')) add('test', `${pre}python -m pytest`);
    else if (isDir(root, 'tests')) add('test', `${pre}python -m unittest discover -s tests`);
    if (text.includes('ruff') || exists(root, 'ruff.toml')) add('lint', `${pre}ruff check .`);
    if (text.includes('flake8') || exists(root, '.flake8')) add('lint', `${pre}flake8`);
    if (text.includes('mypy')) add('lint', `${pre}mypy .`);
    if (text.includes('pip-audit')) add('audit', `${pre}pip-audit`);
  }
  if (exists(root, 'go.mod')) { stack.push('Go'); add('test', 'go test ./...'); add('build', 'go build ./...'); add('lint', 'go vet ./...'); }
  if (exists(root, 'Cargo.toml')) { stack.push('Rust'); add('test', 'cargo test'); add('build', 'cargo build'); add('lint', 'cargo clippy'); }
  if (exists(root, 'pom.xml')) { const m = exists(root, 'mvnw') ? './mvnw' : 'mvn'; stack.push('Java (Maven)'); add('test', `${m} test`); add('build', `${m} package`); }
  if (exists(root, 'build.gradle') || exists(root, 'build.gradle.kts')) {
    const g = exists(root, 'gradlew') ? './gradlew' : 'gradle'; stack.push('Java/Kotlin (Gradle)'); add('test', `${g} test`); add('build', `${g} build`);
  }
  const make = read(root, 'Makefile');
  for (const [t, kind] of [['test', 'test'], ['build', 'build'], ['lint', 'lint'], ['check', 'lint'], ['audit', 'audit']])
    if (new RegExp(`^${t}\\s*:`, 'm').test(make)) add(kind, `make ${t}`);
  return { stack, commands: cmds };
}
function safeList(root) { try { return fs.readdirSync(root); } catch { return []; } }

// ---------- AI tools ----------

export const TOOLS = [
  { id: 'claude', name: 'Claude Code', found: (r) => isDir(r, '.claude') || exists(r, 'CLAUDE.md') },
  { id: 'cursor', name: 'Cursor', found: (r) => isDir(r, '.cursor') || exists(r, '.cursorrules') },
  { id: 'copilot', name: 'GitHub Copilot', found: (r) => exists(r, '.github/copilot-instructions.md') || isDir(r, '.github/instructions') },
  { id: 'codex', name: 'OpenAI Codex', found: (r) => isDir(r, '.codex') || exists(r, 'AGENTS.md') },
  { id: 'gemini', name: 'Gemini CLI', found: (r) => isDir(r, '.gemini') || exists(r, 'GEMINI.md') },
  { id: 'aider', name: 'Aider', found: (r) => exists(r, '.aider.conf.yml') || exists(r, 'CONVENTIONS.md') || exists(r, '.aider.chat.history.md') },
  { id: 'windsurf', name: 'Windsurf', found: (r) => isDir(r, '.windsurf') || exists(r, '.windsurfrules') || isDir(r, '.devin') },
  { id: 'continue', name: 'Continue', found: (r) => isDir(r, '.continue') },
];
// AGENTS.md that setup itself created (no tool found the first time) must not make the next run think Codex is used.
export function detectTools(root) {
  const ours = !!loadManifest(root)?.files?.['AGENTS.md']?.created;
  return TOOLS.filter((t) => (t.id === 'codex' && ours ? isDir(root, '.codex') : t.found(root))).map((t) => t.id);
}

const MDC_HEAD = '---\ndescription: Saving tokens with tokenlite (test, build, lint and review commands)\nalwaysApply: true\n---\n';
const CONTINUE_HEAD = '---\nname: tokenlite\nalwaysApply: true\n---\n';

export function extraRules(commands, via = '') {
  const t = via === 'npx' ? 'npx tokenlite' : 'tokenlite';
  const lines = ['## Commands for this project (tokenlite setup)',
    `- Run tests, builds, lint and audits as \`${t} run -- <command>\`: it prints only the errors that matter and keeps the exit code.`];
  const any = Object.values(commands).some((l) => l.length);
  for (const k of ['test', 'build', 'lint', 'audit']) if (commands[k].length) lines.push(`  - ${k}: ${commands[k].map((c) => `\`${t} run -- ${c}\``).join(', ')}`);
  if (!any) lines.push('  - No test, build or lint commands were found; use it for any of them.');
  lines.push(`- Before reading many files, run \`${t} map\` (or \`${t} map <folder>\`). For a task, \`${t} pack <paths> --focus-from=task.md\` bundles only the code it needs.`);
  lines.push(`- For reviews and commit messages, use \`${t} diff\` (\`--all\` for unstaged changes) instead of the raw git diff.`);
  return lines.join('\n');
}

// ---------- plan, apply, undo ----------

const rel = (root, f) => path.relative(root, f).split(path.sep).join('/');
const loadManifest = (root) => { const m = obj(json(root, MANIFEST)); return m && obj(m.files) && Array.isArray(m.deny) && Array.isArray(m.dirs) ? m : null; };
const blockOf = (text, comment) => {
  if (text == null) return null;
  const [open, close] = markers(comment);
  const m = new RegExp(`${escape(open)}\\n([\\s\\S]*?)\\n${escape(close)}`).exec(text);
  return m ? m[1] : null;
};

// What setup will write, as steps { file, old, next, note }, plus the manifest that undo needs.
export function planSetup(root, { via = '' } = {}) {
  const proj = detectProject(root), found = detectTools(root);
  const body = `${RULES}\n\n${extraRules(proj.commands, via)}`;
  const steps = [], prev = loadManifest(root) || { tool: 'tokenlite', version: 1, files: {}, deny: [], hook: false, dirs: [] };
  const man = JSON.parse(JSON.stringify(prev));
  const md = (f, note, head = '', comment = 'html', text = body) => {
    const file = path.join(root, f);
    const st = upsertBlock(file, text, { comment, prefix: head });
    st.note = note;
    if (st.changed && !man.files[f]) {
      man.files[f] = { created: st.old == null, block: blockOf(st.old, comment), tail: st.old != null && blockOf(st.old, comment) == null ? /\s*$/.exec(st.old)[0] : null, head };
      let d = path.posix.dirname(f);
      while (d !== '.' && !isDir(root, d)) { if (!man.dirs.includes(d)) man.dirs.push(d); d = path.posix.dirname(d); }
    }
    steps.push(st);
  };
  if (found.includes('claude')) {
    md('CLAUDE.md', 'tokenlite section');
    const f = '.claude/settings.json';
    const st = claudeSettings(path.join(root, f), { hook: hookEntry(via) });
    st.note = st.note || `PreToolUse hook "${hookEntry(via).command}", Read deny rules`;
    if (st.changed) {
      man.files[f] ??= { created: st.old == null, settings: true, before: st.old };
      man.files[f].after = st.next;
      if (st.old == null && !isDir(root, '.claude') && !man.dirs.includes('.claude')) man.dirs.push('.claude');
      for (const d of st.denyAdded) if (!man.deny.includes(d)) man.deny.push(d);
      if (st.hookAdded) man.hook = true;
    }
    steps.push(st);
  }
  if (found.includes('cursor')) md('.cursor/rules/tokenlite.mdc', 'Cursor project rule, always applied', MDC_HEAD);
  if (found.includes('copilot')) md('.github/copilot-instructions.md', 'tokenlite section');
  if (found.includes('codex') || found.includes('windsurf') || !found.length || prev.files['AGENTS.md'])
    md('AGENTS.md', found.length ? 'tokenlite section' : 'tokenlite section; no AI tool found, AGENTS.md is read by most of them');
  if (found.includes('gemini')) md('GEMINI.md', 'tokenlite section');
  if (found.includes('aider')) {
    md('CONVENTIONS.md', 'tokenlite section');
    const conf = read(root, '.aider.conf.yml');
    if (/^read\s*:/m.test(conf) && blockOf(conf, '#') == null) {
      steps.push({ file: path.join(root, '.aider.conf.yml'), old: conf, next: conf, changed: false, note: 'has its own read: list; add CONVENTIONS.md to it yourself' });
    } else md('.aider.conf.yml', 'read: CONVENTIONS.md', '', '#', 'read: CONVENTIONS.md');
  }
  if (found.includes('continue')) md('.continue/rules/tokenlite.md', 'Continue rule, always applied', CONTINUE_HEAD);
  const manText = JSON.stringify(man, null, 2) + '\n';
  const mfile = path.join(root, MANIFEST), mold = readOrNull(mfile);
  if (steps.some((s) => s.changed) || (mold != null && mold !== manText)) steps.push({ file: mfile, old: mold, next: manText, changed: mold !== manText, note: 'what setup added, for --undo' });
  return { project: proj, tools: found, steps };
}

// Removes the marked block. If setup appended it, the file's original ending comes back too.
function removeBlock(text, comment, rec) {
  const [open, close] = markers(comment);
  const re = new RegExp(`${escape(open)}[\\s\\S]*?${escape(close)}\\n?`);
  if (!re.test(text)) return text;
  if (rec && rec.block != null) return text.replace(new RegExp(`${escape(open)}[\\s\\S]*?${escape(close)}`), () => `${open}\n${rec.block}\n${close}`);
  const at = text.search(re);
  const before = text.slice(0, at), after = text.slice(at).replace(re, '');
  if (!after.trim() && rec && rec.tail != null) return before.replace(/\s*$/, '') + rec.tail;
  if (!after.trim()) return before.replace(/\s*$/, before.trim() ? '\n' : '');
  return before + after;
}

export function planUndo(root) {
  const man = loadManifest(root), steps = [];
  const files = man ? Object.keys(man.files) : ['CLAUDE.md', '.claude/settings.json', 'AGENTS.md', 'GEMINI.md', 'CONVENTIONS.md', '.aider.conf.yml',
    '.github/copilot-instructions.md', '.cursor/rules/tokenlite.mdc', '.continue/rules/tokenlite.md'];
  for (const f of files) {
    const file = path.join(root, f), old = readOrNull(file), rec = man ? man.files[f] : null;
    if (old == null) continue;
    let next, note;
    if (f === '.claude/settings.json' && rec && rec.after === old) {     // untouched since setup: put the original back
      steps.push({ file, old, next: rec.created ? null : rec.before, changed: true, note: rec.created ? 'created by setup' : 'restore the version before setup' });
      continue;
    }
    if (f === '.claude/settings.json') {
      let j;
      try { j = JSON.parse(old); } catch { steps.push({ file, old, next: old, changed: false, note: 'not valid JSON, left alone' }); continue; }
      if (!j || typeof j !== 'object' || Array.isArray(j)) continue;
      const hook = (!man || man.hook) && removeHook(j);
      const deny = man ? man.deny : [];
      let n = 0;
      if (j.permissions && Array.isArray(j.permissions.deny) && deny.length) {
        const before = j.permissions.deny.length;
        j.permissions.deny = j.permissions.deny.filter((d) => !deny.includes(d));
        n = before - j.permissions.deny.length;
        if (!j.permissions.deny.length) delete j.permissions.deny;
        if (!Object.keys(j.permissions).length) delete j.permissions;
      }
      next = rec?.created && !Object.keys(j).length ? null : JSON.stringify(j, null, 2) + '\n';
      note = [hook ? 'remove hook' : '', n ? `remove ${n} deny rules` : ''].filter(Boolean).join(', ') || 'nothing of ours';
      if (next !== null && !hook && !n) next = old;
    } else {
      const comment = f === '.aider.conf.yml' ? '#' : 'html';
      next = removeBlock(old, comment, rec);
      note = 'remove tokenlite section';
      const head = rec?.head ?? (f.endsWith('tokenlite.mdc') ? MDC_HEAD : f.endsWith('tokenlite.md') ? CONTINUE_HEAD : '');
      if ((rec ? rec.created : head !== '') && (!next.trim() || next.trim() === head.trim())) { next = null; note = 'created by setup'; }
    }
    steps.push({ file, old, next, changed: next !== old, note });
  }
  if (man) steps.push({ file: path.join(root, MANIFEST), old: read(root, MANIFEST), next: null, changed: true, note: 'setup record' });
  return { steps, dirs: man ? [...man.dirs, '.tokenlite'] : [] };
}

export function applySteps(root, steps, dirs = []) {
  for (const s of steps) {
    if (!s.changed) continue;
    if (s.next === null) { fs.rmSync(s.file, { force: true }); continue; }
    fs.mkdirSync(path.dirname(s.file), { recursive: true });
    fs.writeFileSync(s.file, s.next);
  }
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) {             // deepest first; only if now empty
    try { fs.rmdirSync(path.join(root, d)); } catch { /* not empty or gone */ }
  }
}

const NAMES = Object.fromEntries(TOOLS.map((t) => [t.id, t.name]));
const action = (s) => s.next === null ? 'delete' : s.old == null ? 'create' : 'update';

export function stepLines(root, steps) {
  const out = [];
  for (const s of steps) {
    if (s.changed) out.push(`  ${action(s)}  ${rel(root, s.file)}  (${s.note})`);
    else if (s.note && /left alone|yourself|not added/.test(s.note)) out.push(`  skip    ${rel(root, s.file)}  (${s.note})`);
  }
  return out;
}

export function setupReport(root, plan) {
  const { project, tools, steps } = plan;
  const out = [`Project: ${project.stack.join(', ') || 'no known stack found'}`];
  const any = Object.values(project.commands).some((l) => l.length);
  out.push(any ? 'Commands found:' : 'Commands found: none');
  for (const k of ['test', 'build', 'lint', 'audit']) if (project.commands[k].length) out.push(`  ${k.padEnd(6)}${project.commands[k].join(', ')}`);
  out.push(`AI tools found: ${tools.map((t) => NAMES[t]).join(', ') || 'none (writing AGENTS.md, which most AI tools read)'}`);
  const missing = TOOLS.filter((t) => !tools.includes(t.id)).map((t) => t.name);
  if (missing.length) out.push(`Not found here, nothing written for them: ${missing.join(', ')}`);
  out.push('', 'Plan:');
  const lines = stepLines(root, steps);
  out.push(...lines);
  if (!steps.some((s) => s.changed)) out.push('  nothing to change: already set up');
  out.push('');
  if (tools.includes('claude')) out.push('Claude Code: enforced by a hook. Noisy test, build and lint commands are rewritten to `tokenlite run -- ...`; your permission rules and prompts still apply.');
  const soft = tools.filter((t) => t !== 'claude').map((t) => NAMES[t]);
  if (!tools.length) soft.push('AGENTS.md readers');
  if (soft.length) out.push(`${soft.join(', ')}: instructions only. The model is asked to follow them; nothing enforces it.`);
  return out.join('\n');
}
