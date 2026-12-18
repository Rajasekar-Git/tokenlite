import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { trimLog } from '../src/trim.js';
import { buildMap } from '../src/map.js';
import { pack, slim } from '../src/pack.js';
import { compactDiff, collapseRemovals } from '../src/diff.js';
import { plan, apply } from '../src/init.js';
import { listFiles } from '../src/files.js';

let dir;
const w = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenlite-'));
  w('src/app/cart/cart.component.ts', `import { Component } from '@angular/core';
// a comment that pack removes
@Component({ selector: 'app-cart', templateUrl: './cart.component.html' })
export class CartComponent {
  items: number[] = [];
  add(x: number): void { this.items.push(x); }
  total(): number { return this.items.reduce((a, b) => a + b, 0); }
}
`);
  w('src/app/cart/cart.service.ts', `import { Injectable } from '@angular/core';\n@Injectable({ providedIn: 'root' })\nexport class CartService {\n  load() { return []; }\n}\nexport const MAX_ITEMS = 10;\n`);
  w('src/app/cart/cart.component.spec.ts', `describe('x', () => {});\n`);
  w('api/orders.py', `# orders module\nclass OrderService:\n    def __init__(self):\n        pass\n\n    def create(self, item):\n        return item\n\n    def _hidden(self):\n        pass\n\n\ndef list_orders():\n    return []\n`);
  w('api/__init__.py', '');
  w('src/app/cart/cart.template.test.mjs', 'export const t = 1;\n');
  w('node_modules/lib/index.js', 'module.exports = 1;\n');
  w('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: {} }));
  git('init', '-q'); git('add', '.'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('trim groups the same error across many files', () => {
  const errs = Array.from({ length: 40 }, (_, i) => `src/app/f${i}.ts:${i + 3}:5 - error TS2304: Cannot find name 'foo'.`);
  const log = ['building...', ...errs, 'Found 40 errors.'].join('\n');
  const r = trimLog(log);
  assert.match(r.text, /40× TS2304/);
  assert.match(r.text, /\(40 files\)/);
  assert.match(r.text, /Found 40 errors/);
  assert.ok(r.text.split('\n').filter((l) => l.includes('Cannot find name')).length <= 4, r.text);
  assert.ok(r.after < r.before / 3);
});

test('trim always keeps the test summary line', () => {
  const log = [...Array.from({ length: 300 }, (_, i) => `  ✓ test ${i}`), 'Tests:       1 failed, 299 passed, 300 total'].join('\n');
  assert.match(trimLog(log).text, /Tests: +1 failed/);
});

test('files skip node_modules and lockfiles', () => {
  const f = listFiles(['.'], dir);
  assert.ok(f.includes('api/orders.py'));
  assert.ok(!f.some((x) => x.includes('node_modules') || x.includes('package-lock')));
});

test('map shows Angular pieces and Python classes, not tests', () => {
  const r = buildMap(['.'], { root: dir });
  assert.match(r.text, /^src\/app\/cart\/\n  cart\.component\.ts: component <app-cart> CartComponent\{add,total\}/m);
  assert.match(r.text, /service CartService\{load\}/);
  assert.match(r.text, /const MAX_ITEMS/);
  assert.match(r.text, /class OrderService\{__init__,create\}; def list_orders/);
  assert.doesNotMatch(r.text, /spec\.ts/);
  assert.doesNotMatch(r.text, /_hidden/);
});

test('pack strips comments and respects the budget', () => {
  assert.doesNotMatch(slim('// x\nconst a = 1; // keep inline\n', 'a.ts'), /^\/\/ x/m);
  assert.match(slim('// x\nconst a = 1; // keep inline\n', 'a.ts'), /keep inline/);
  const r = pack(['src/app/cart'], { root: dir, budget: 100000 });
  assert.match(r.text, /=== src\/app\/cart\/cart.component.ts ===/);
  assert.doesNotMatch(r.text, /a comment that pack removes/);
  const small = pack(['.'], { root: dir, budget: 60 });
  assert.match(small.text, /not included/);
  const one = pack(['api/orders.py'], { root: dir, budget: 20 });
  assert.equal(one.included, 1);
  assert.match(one.text, /raise --budget/);
});

test('diff leaves out lockfiles and whitespace-only changes', () => {
  w('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { a: { version: '1.0.0' } } }, null, 2));
  w('api/orders.py', fs.readFileSync(path.join(dir, 'api/orders.py'), 'utf8').replace('return []', 'return ["a"]'));
  w('src/app/cart/cart.service.ts', fs.readFileSync(path.join(dir, 'src/app/cart/cart.service.ts'), 'utf8').replace('load()', 'load( )').replace(/\n/g, '  \n'));
  git('add', '.');
  const r = compactDiff({ cwd: dir });
  assert.match(r.text, /return \["a"\]/);
  assert.doesNotMatch(r.text, /lockfileVersion/);
  assert.match(r.text, /left out.*package-lock\.json/);
});

test('init writes its blocks once and keeps existing content', () => {
  w('CLAUDE.md', '# My project\nKeep this line.\n');
  w('.claude/settings.json', JSON.stringify({ permissions: { allow: ['Bash(npm test)'] } }));
  apply(plan(dir));
  apply(plan(dir));                                   // second run changes nothing
  const md = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8');
  assert.match(md, /Keep this line/);
  assert.equal(md.match(/tokenlite:start/g).length, 1);
  const s = JSON.parse(fs.readFileSync(path.join(dir, '.claude/settings.json'), 'utf8'));
  assert.deepEqual(s.permissions.allow, ['Bash(npm test)']);
  assert.ok(s.permissions.deny.includes('Read(./node_modules/**)'));
  assert.ok(plan(dir).every((st) => !st.changed));
});

test('diff collapses long removed blocks but keeps short ones', () => {
  const big = ['@@ -1,20 +1,1 @@', ...Array.from({ length: 20 }, (_, i) => `-old ${i}`), '+new'].join('\n');
  const r = collapseRemovals(big);
  assert.match(r, /-old 2\n-  \.\.\. \(17 more removed lines\)\n\+new/);
  assert.equal(collapseRemovals('-a\n-b\n+c'), '-a\n-b\n+c');
  assert.equal(collapseRemovals('--- a/x\n+++ b/x'), '--- a/x\n+++ b/x');
});

test('map hides test files and empty files, and says so', () => {
  const r = buildMap(['.'], { root: dir });
  assert.doesNotMatch(r.text, /template\.test\.mjs|^  __init__\.py/m);
  assert.match(r.text, /1 file with nothing to list/);
  const tight = buildMap(['.'], { root: dir, maxTokens: 15 });
  assert.match(tight.text, /Narrow it: tokenlite map /);
});
