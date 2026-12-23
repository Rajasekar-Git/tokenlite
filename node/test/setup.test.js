// run, hook, init --auto, setup and askpass. The fixtures and expected values (including hashes) are the same in
// python/tests/test_setup.py: equal values there and here mean both implementations give byte-identical output.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rewrite, isNoisy, plainWords } from '../src/hook.js';
import { runEnv } from '../src/run.js';
import { dialogText, backend } from '../src/askpass.js';
import { detectProject, detectTools, planSetup, planUndo, applySteps, setupReport } from '../src/setup.js';
import { plan, apply } from '../src/init.js';
import { trimLog } from '../src/trim.js';
import { FIXTURES } from './fixtures.js';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'tokenlite.js');
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16);
let tmp, home;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenlite-setup-')); home = path.join(tmp, 'home'); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const write = (root, files) => {
  for (const [f, s] of Object.entries(files)) {
    const p = path.join(root, ...f.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    if (s !== null) fs.writeFileSync(p, s);
  }
};
const snapshot = (root) => {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
    const r = d ? `${d}/${e.name}` : e.name;
    if (e.isDirectory()) walk(r); else out.push(r);
  } };
  walk('');
  return out.sort().map((r) => `=== ${r} ===\n${fs.readFileSync(path.join(root, r), 'utf8')}`).join('\n');
};

export const PROJECTS = {
  angular: {
    'package.json': JSON.stringify({ name: 'shop', scripts: { start: 'ng serve', build: 'ng build', test: 'ng test', lint: 'ng lint' },
      dependencies: { '@angular/core': '^18.0.0' }, devDependencies: { typescript: '~5.4.0' } }),
    'angular.json': '{"projects":{}}', 'tsconfig.json': '{}',
    'CLAUDE.md': '# Shop\nUse signals.\n',
    '.claude/settings.json': JSON.stringify({ permissions: { allow: ['Bash(npm test)'] },
      hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'prettier --check' }] }] } }),
    '.github/copilot-instructions.md': 'Be brief.\n',
  },
  python: {
    'pyproject.toml': '[project]\nname = "api"\ndependencies = ["fastapi"]\n\n[tool.ruff]\nline-length = 100\n\n[tool.pytest.ini_options]\naddopts = "-q"\n',
    'poetry.lock': '', 'tests/test_x.py': '', '.cursorrules': 'Be nice.\n', 'Makefile': 'test:\n\tpytest\n',
  },
  mixed: {
    'package.json': JSON.stringify({ scripts: { test: 'vitest run', build: 'tsc -p .' }, devDependencies: { typescript: '5' } }),
    'pnpm-lock.yaml': '', 'requirements-dev.txt': 'pytest\nflake8\n', 'go.mod': 'module x\n',
    'AGENTS.md': '# Agents', '.aider.conf.yml': 'read: [NOTES.md]\n', '.continue/config.yaml': 'name: x\n', 'GEMINI.md': 'Gem.\n',
  },
  empty: { 'README.md': 'hi\n' },
};

export const DETECTED = {
  angular: { stack: ['Node.js', 'TypeScript', 'Angular'], commands: { test: ['npm test -- --watch=false'], build: ['npm run build'], lint: ['npm run lint'], audit: ['npm audit'] }, tools: ['claude', 'copilot'] },
  python: { stack: ['Python', 'FastAPI'], commands: { test: ['poetry run python -m pytest', 'make test'], build: [], lint: ['poetry run ruff check .'], audit: [] }, tools: ['cursor'] },
  mixed: { stack: ['Node.js', 'TypeScript', 'Python', 'Go'], commands: { test: ['pnpm test', 'python -m pytest', 'go test ./...'], build: ['pnpm run build', 'go build ./...'], lint: ['flake8', 'go vet ./...'], audit: ['pnpm audit'] }, tools: ['codex', 'gemini', 'aider', 'continue'] },
  empty: { stack: [], commands: { test: [], build: [], lint: [], audit: [] }, tools: [] },
};

// sha of the setup report and of the whole project after `setup`; equal in python/tests/test_setup.py.
export const HASHES = {
  angular: ['44c6897a52aab22c', 'd1dcccf495528e3d'],
  python: ['0c84fc233ec048f0', 'd5f09a548d07d7bd'],
  mixed: ['5374eac7c8c3c349', '0cf36a21a50eaf29'],
  empty: ['74898216172d2059', '49646b4969cbeff6'],
};

for (const name of Object.keys(PROJECTS)) {
  test(`setup on the ${name} fixture: detects, writes once, undoes exactly`, () => {
    const root = path.join(tmp, name);
    write(root, PROJECTS[name]);
    const original = snapshot(root);
    const { stack, commands } = detectProject(root);
    assert.deepEqual({ stack, commands, tools: detectTools(root) }, DETECTED[name]);
    const p = planSetup(root, { via: '' });
    const report = setupReport(root, p);
    applySteps(root, p.steps);
    const after1 = snapshot(root);
    if (process.env.TOKENLITE_PRINT_HASHES) console.log(name, JSON.stringify([sha(report), sha(after1)]));
    assert.deepEqual([sha(report), sha(after1)], HASHES[name]);
    for (const f of Object.keys(PROJECTS[name])) if (PROJECTS[name][f] !== null && f !== '.claude/settings.json') {
      assert.ok(fs.readFileSync(path.join(root, ...f.split('/')), 'utf8').includes(PROJECTS[name][f]), `${f} keeps the user's content`);
    }
    const again = planSetup(root, { via: '' });                // idempotent: nothing to change the second time
    assert.ok(again.steps.every((s) => !s.changed), 'second run changes nothing');
    assert.match(setupReport(root, again), /nothing to change: already set up/);
    const u = planUndo(root);
    applySteps(root, u.steps, u.dirs);
    assert.equal(snapshot(root), original, 'undo restores every file byte for byte and removes what setup created');
  });
}

test('setup keeps existing settings and hooks, adds the hook once, and says what is enforced', () => {
  const root = path.join(tmp, 'angular2');
  write(root, PROJECTS.angular);
  const p = planSetup(root, {});
  applySteps(root, p.steps);
  applySteps(root, planSetup(root, {}).steps);
  const s = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8'));
  assert.deepEqual(s.permissions.allow, ['Bash(npm test)']);
  assert.equal(s.hooks.PreToolUse.length, 2);
  assert.deepEqual(s.hooks.PreToolUse[0], { matcher: 'Edit', hooks: [{ type: 'command', command: 'prettier --check' }] });
  assert.deepEqual(s.hooks.PreToolUse[1], { matcher: 'Bash', hooks: [{ type: 'command', command: 'tokenlite hook', timeout: 10, onFailure: 'continue' }] });
  const r = setupReport(root, p);
  assert.match(r, /Claude Code: enforced by a hook/);
  assert.match(r, /GitHub Copilot: instructions only\. The model is asked to follow them; nothing enforces it\./);
  // a user edit after setup: undo removes only tokenlite's parts and keeps the edit
  s.env = { FOO: '1' };
  fs.writeFileSync(path.join(root, '.claude/settings.json'), JSON.stringify(s, null, 2) + '\n');
  const u = planUndo(root);
  applySteps(root, u.steps, u.dirs);
  const back = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8'));
  assert.deepEqual(back, { permissions: { allow: ['Bash(npm test)'] }, hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'prettier --check' }] }] }, env: { FOO: '1' } });
});

test('init --auto merges the hook into existing settings, idempotent; plain init adds no hook', () => {
  const root = path.join(tmp, 'init-auto');
  write(root, { '.claude/settings.json': JSON.stringify({ model: 'x', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'guard.sh' }] }], Stop: [] } }) });
  apply(plan(root));
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8')).hooks.PreToolUse.length, 1);
  apply(plan(root, { auto: true }));
  apply(plan(root, { auto: true }));
  const text = fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8');
  const s = JSON.parse(text);
  assert.equal(s.model, 'x');
  assert.deepEqual(s.hooks.Stop, []);
  assert.deepEqual(s.hooks.PreToolUse.map((g) => g.hooks.map((h) => h.command)), [['guard.sh'], ['tokenlite hook']]);
  assert.ok(plan(root, { auto: true }).every((st) => !st.changed));
  assert.equal(sha(text), '085d4364ab11499a');
  write(root, { '.claude/settings.json': '{"hooks": "oops"}' });
  const st = plan(root, { auto: true }).find((x) => x.file.endsWith('settings.json'));
  assert.match(st.note, /hook not added/);
  assert.equal(JSON.parse(st.next).hooks, 'oops');
});

const hookIn = (command, extra = {}) => JSON.stringify({ session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command, description: 'd', ...extra }, tool_use_id: 't' });
const wrapped = (command, cmd2, extra = {}) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: cmd2, description: 'd', ...extra } } });

export const HOOK_CASES = [
  ['npm test', 'tokenlite run -- npm test'],
  ['CI=1 npx jest --ci', 'CI=1 tokenlite run -- npx jest --ci'],
  ['uv run pytest -x tests/test_api.py::test_create', 'tokenlite run -- uv run pytest -x tests/test_api.py::test_create'],
  ['python -m unittest discover -s tests', 'tokenlite run -- python -m unittest discover -s tests'],
  ['ng build --configuration production', 'tokenlite run -- ng build --configuration production'],
  ['npm run lint:fix', 'tokenlite run -- npm run lint:fix'],
  ['./gradlew clean test', 'tokenlite run -- ./gradlew clean test'],
  ['cargo test', 'tokenlite run -- cargo test'],
  ['npm audit', 'tokenlite run -- npm audit'],
  ['npm test | tail -5', ''], ['npm test > out.txt 2>&1', ''], ['cd web && npm test', ''], ['npm test; echo done', ''],
  ['tokenlite run -- npm test', ''], ['npx tokenlite run -- npm test', ''], ['npm audit --json', ''], ['ng test --watch', ''],
  ['pytest -k "slow and not db"', ''], ['ls -la', ''], ['git status', ''], ['npm install', ''], ['echo $(npm test)', ''], ['', ''],
];

test('hook rewrites plain noisy commands and leaves everything else alone', () => {
  for (const [cmd, out] of HOOK_CASES) assert.equal(rewrite(hookIn(cmd), { files: [] }), out ? wrapped(cmd, out) : '', cmd);
  assert.equal(rewrite(hookIn('npm test', { timeout: 60000 }), { files: [] }), wrapped('npm test', 'tokenlite run -- npm test', { timeout: 60000 }));
  assert.equal(rewrite(hookIn('npm test'), { files: [], via: 'npx' }), wrapped('npm test', 'npx --no tokenlite run -- npm test'));
  assert.equal(rewrite(hookIn('npm test', { run_in_background: true }), { files: [] }), '');
  assert.equal(rewrite(JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: 'a', command: 'npm test' } }), { files: [] }), '');
  for (const bad of ['', 'not json', '{"tool_name":"Bash"}', '{"tool_name":"Bash","tool_input":"npm test"}', '[1,2]', 'null', '{"tool_name":"Bash","tool_input":{"command":42}}'])
    assert.equal(rewrite(bad, { files: [] }), '', bad);
  assert.deepEqual(plainWords('npm   test'), ['npm', 'test']);
  assert.ok(isNoisy(['pnpm', 'exec', 'vitest', 'run']) && !isNoisy(['npm', 'start']));
});

test('hook leaves a command alone when a deny or ask rule could concern it', () => {
  const f = path.join(tmp, 'rules.json');
  for (const [rules, out] of [[{ deny: ['Bash(npm publish:*)'] }, ''], [{ ask: ['Bash(npm run deploy)'] }, ''], [{ deny: ['Bash(*)'] }, ''],
    [{ deny: ['Bash(rm -rf *)', 'Read(./.env)'] }, 'tokenlite run -- npm test'], [{ allow: ['Bash(npm test)'] }, 'tokenlite run -- npm test']]) {
    fs.writeFileSync(f, JSON.stringify({ permissions: rules }));
    assert.equal(rewrite(hookIn('npm test'), { files: [f] }), out ? wrapped('npm test', out) : '', JSON.stringify(rules));
  }
  fs.writeFileSync(f, '{broken');
  assert.equal(rewrite(hookIn('npm test'), { files: [f] }), '');
});

const cli = (args, opts = {}) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', input: opts.input ?? '', env: { ...process.env, TOKENLITE_HOME: home, ...(opts.env || {}) }, cwd: opts.cwd });

test('hook command fails open and never blocks', () => {
  for (const input of ['garbage', '', hookIn('ls')]) {
    const r = cli(['hook'], { input });
    assert.equal(r.status, 0); assert.equal(r.stdout, '');
  }
  const r = cli(['hook'], { input: hookIn('npm test'), cwd: tmp, env: { HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: '' } });
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.updatedInput.command, 'tokenlite run -- npm test');
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, undefined, 'never approves on its own');
});

test('run keeps the exit code, trims the output, and reports a missing command as 127', () => {
  for (const code of [0, 1, 7, 255]) assert.equal(cli(['run', '--', process.execPath, '-e', `process.exit(${code})`]).status, code);
  const miss = cli(['run', '--', 'no-such-command-tokenlite-test']);
  assert.equal(miss.status, 127);
  assert.match(miss.stderr, /command not found: no-such-command-tokenlite-test/);
  const log = FIXTURES['angular build (ng build)'].log;
  const f = path.join(tmp, 'build.log');
  fs.writeFileSync(f, log);
  const r = cli(['run', '--', process.execPath, '-e', `process.stdout.write(require('fs').readFileSync(${JSON.stringify(f)}, 'utf8')); process.stderr.write('Error: boom\\n'); process.exit(3)`]);
  assert.equal(r.status, 3);
  assert.equal(r.stdout, trimLog(log + 'Error: boom\n').text + '\n');
  assert.match(r.stderr, /\[tokenlite\] .*smaller/);
  assert.equal(cli(['run', '--', process.execPath, '-e', 'console.log("short and fine")']).stdout, 'short and fine\n');
  assert.equal(cli(['run']).status, 2);
});

test('askpass: the dialog text names the command, and the test backend needs TOKENLITE_TEST=1', () => {
  assert.equal(dialogText("Password for 'https://me@github.com': ", { TOKENLITE_RUN_CMD: 'git push' }),
    "Password for 'https://me@github.com':\n\nRequested by: git push\n\nThe AI tool does not see what you type. Cancel if you did not expect this command.");
  assert.equal(backend({ TOKENLITE_ASKPASS_BACKEND: 'fake' }, 'darwin'), 'osascript');
  assert.equal(backend({ TOKENLITE_ASKPASS_BACKEND: 'fake', TOKENLITE_TEST: '1' }, 'darwin'), 'fake');
  assert.equal(backend({ PATH: '' }, 'linux'), null);
  const env = { TOKENLITE_TEST: '1', TOKENLITE_ASKPASS_BACKEND: 'fake' };
  const ok = cli(['askpass', 'Password:'], { env: { ...env, TOKENLITE_ASKPASS_FAKE_ANSWER: 's3cret' } });
  assert.equal(ok.status, 0); assert.equal(ok.stdout, 's3cret\n');
  const no = cli(['askpass', 'Password:'], { env });
  assert.equal(no.status, 1); assert.equal(no.stdout, '');
});

test('run: askpass variables only without a terminal, user values kept', () => {
  const shim = () => '/x/askpass';
  assert.equal(runEnv(['sudo', '-A', 'ls'], { env: {}, tty: true, shim }).SUDO_ASKPASS, undefined);
  const e = runEnv(['git', 'push'], { env: { GIT_ASKPASS: '/mine' }, tty: false, shim });
  assert.deepEqual([e.SUDO_ASKPASS, e.GIT_ASKPASS, e.SSH_ASKPASS, e.SSH_ASKPASS_REQUIRE, e.TOKENLITE_RUN_CMD], ['/x/askpass', '/mine', '/x/askpass', 'force', 'git push']);
  assert.equal(runEnv(['x'], { env: {}, tty: false, shim: () => { throw new Error('read-only'); } }).SUDO_ASKPASS, undefined);
});

test('run: a password from askpass is used by the command but never appears in the output', () => {
  const secret = 'Tr0ub4dor&3-not-for-the-AI';
  // The "program" asks for a password through SUDO_ASKPASS, as sudo -A does, checks it and prints only the result.
  const prog = `const { execFileSync } = require('child_process');
const pw = execFileSync(process.env.SUDO_ASKPASS, ['[sudo] password for me:'], { encoding: 'utf8', shell: process.platform === 'win32' }).replace(/\\r?\\n$/, '');
console.log(pw === process.env.EXPECTED ? 'auth ok' : 'auth failed'); console.error('Error: example failure line'); process.exit(pw === process.env.EXPECTED ? 0 : 1);`;
  const r = cli(['run', '--', process.execPath, '-e', prog], { env: { TOKENLITE_TEST: '1', TOKENLITE_ASKPASS_BACKEND: 'fake', TOKENLITE_ASKPASS_FAKE_ANSWER: secret, EXPECTED: secret } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /auth ok/);
  assert.ok(!r.stdout.includes(secret) && !r.stderr.includes(secret), 'secret must not reach the output');
  const stats = path.join(home, 'stats.jsonl');
  assert.ok(!fs.existsSync(stats) || !fs.readFileSync(stats, 'utf8').includes(secret));
  for (const f of fs.readdirSync(home)) assert.ok(!fs.readFileSync(path.join(home, f), 'utf8').includes(secret), f);
});
