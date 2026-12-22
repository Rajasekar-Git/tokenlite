// pack --focus. The fixtures and the expected hashes are the same in python/tests/test_focus.py: equal hashes there
// and here mean both implementations give byte-identical output.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pack, slim } from '../src/pack.js';
import { focusFromText, parseFocus, plainWords, nameParts } from '../src/focus.js';
import { listFiles, readText, CODE } from '../src/files.js';
import { buildMap } from '../src/map.js';
import { estimateTokens } from '../src/trim.js';

const range = (n) => Array.from({ length: n }, (_, i) => i);

// 30 filler functions, then a class, then the function the task is about: at the very end.
const pyFixture = () => ['"""Wages helpers."""\nimport datetime\n\nRATE = 2\n\n\ndef to_paise(x):\n    return int(round(x * 100))\n\n\n',
  ...range(30).map((i) => `def filler_${i}(a, b=1):\n` + range(6).map((j) => `    x${j} = a * ${j} + b  # step ${j}\n`).join('') + '    return a\n\n\n'),
  'class Sheet:\n    """One week."""\n\n    def __init__(self, rows):\n        self.rows = rows\n\n    def total(self):\n        return sum(self.rows)\n\n\n',
  'def weekly_csv(rows, sep=","):\n    """The CSV download of a week."""\n    lines = []\n'
  + "    for r in rows:\n        lines.append(sep.join([r['name'], str(to_paise(r['net']) * RATE)]))\n"
  + '    return "\\n".join(lines)\n'].join('');

const tsFixture = () => ["import { Injectable } from '@angular/core';\n\n@Injectable({ providedIn: 'root' })\nexport class WagesService {\n"
  + '  private rows: number[] = [];\n\n  toPaise(x: number): number {\n    return Math.round(x * 100);\n  }\n\n',
  ...range(30).map((i) => `  filler${i}(a: number, b = 1): number {\n` + range(6).map((j) => `    const x${j} = a * ${j} + b; // step ${j}\n`).join('') + '    return a;\n  }\n\n'),
  "  weeklyCsv(sep = ','): string {\n    return this.rows.map((r) => String(this.toPaise(r))).join(sep);\n  }\n}\n"].join('');

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16);

// pack exactly as it was before --focus (0.3.1), to prove the output without --focus did not change
function oldPack(targets, budget, root) {
  const files = listFiles(targets.length ? targets : ['.'], root).filter((f) => CODE.test(f));
  const parts = [], skipped = [];
  let used = 0, before = 0;
  for (const f of files) {
    const src = readText(f, root);
    if (src == null) continue;
    before += estimateTokens(src);
    const body = slim(src, f);
    const t = estimateTokens(body) + 10;
    if (used + t > budget) {
      if (!parts.length && !skipped.length) {
        const room = Math.max(200, budget - 60) * 4;
        parts.push(`=== ${f} (first ${Math.round(room / 4)} of ~${t} tokens; raise --budget for all of it) ===\n${body.slice(0, room)}`);
        used = budget; continue;
      }
      skipped.push(f); continue;
    }
    parts.push(`=== ${f} ===\n${body}`); used += t;
  }
  let text = parts.join('\n\n');
  if (skipped.length) {
    const outline = buildMap(skipped, { maxTokens: Math.max(300, Math.floor(budget * 0.15)), root }).text;
    text += `\n\n=== not included (over the ${budget}-token budget); outline only ===\n${outline}`;
  }
  return { text, files: files.length, included: parts.length, before, after: estimateTokens(text) };
}

let dir;
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenlite-focus-'));
  fs.writeFileSync(path.join(dir, 'wages.py'), pyFixture());
  fs.writeFileSync(path.join(dir, 'wages.service.ts'), tsFixture());
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('focus keeps the Python function at the end of the file whole', () => {
  const t = pack(['wages.py'], { root: dir, budget: 600, focus: ['weekly_csv'] }).text;
  assert.ok(t.includes('(focused on weekly_csv: 2 of 34 functions whole, the rest as signatures'), t);
  assert.ok(t.includes('    return "\\n".join(lines)'));                           // the last line of the file is there
  assert.ok(t.includes('def to_paise(x):\n    return int(round(x * 100))'));    // and the function it calls, whole
  assert.ok(t.includes('def filler_7(a, b=1): ...'));
  assert.ok(t.includes('# … 32 outlined (not focused) …'));
  assert.ok(t.includes('class Sheet:\n    """One week."""\n    def __init__(self, rows): ...\n    def total(self): ...\ndef weekly_csv('));
  assert.equal(sha(t), 'a852a8684007b91b');
});

test('focus keeps TypeScript methods whole', () => {
  const t = pack(['wages.service.ts'], { root: dir, budget: 500, focus: parseFocus('weeklyCsv') }).text;
  assert.ok(t.includes("  weeklyCsv(sep = ','): string {\n    return this.rows.map((r) => String(this.toPaise(r))).join(sep);\n  }\n}"), t);
  assert.ok(t.includes('  toPaise(x: number): number {\n    return Math.round(x * 100);\n  }'));
  assert.ok(t.includes('  filler3(a: number, b = 1): number { ... }'));
  assert.ok(t.includes("@Injectable({ providedIn: 'root' })\nexport class WagesService {"));
  assert.equal(sha(t), 'b6a67b7c5d7401b6');
});

test('focused output is under the budget', () => {
  for (const budget of [300, 600, 1500]) {
    for (const [f, w] of [['wages.py', ['weekly_csv']], ['wages.service.ts', ['weeklyCsv']]]) {
      const r = pack([f], { root: dir, budget, focus: w });
      assert.ok(r.after <= budget, `${f} ${budget}: ${r.after}`);
      assert.ok(r.after < r.before);
    }
  }
});

test('focus that matches nothing falls back to the head cut and says so', () => {
  const r = pack(['wages.py'], { root: dir, budget: 600, focus: ['no_such_thing'] });
  assert.match(r.text, /^=== wages\.py \(first 540 of ~\d+ tokens; raise --budget for all of it; --focus matched nothing here\) ===\n/);
  assert.equal(r.text.split('\n').slice(1).join('\n'), oldPack(['wages.py'], 600, dir).text.split('\n').slice(1).join('\n'));
});

test('without focus the output is unchanged', () => {
  for (const [targets, budget] of [[['wages.py'], 600], [['.'], 600], [['.'], 100000], [['wages.service.ts', 'wages.py'], 1500]]) {
    const old = oldPack(targets, budget, dir);
    assert.deepEqual(pack(targets, { root: dir, budget }), old);
    assert.deepEqual(pack(targets, { root: dir, budget, focus: [] }), old);
  }
  assert.equal(sha(pack(['.'], { root: dir, budget: 600 }).text), 'd19d9da7c6377ed7');
});

test('focus words from a task text', () => {
  const text = 'Fix `week_sheet()` in billing/wages.py: csvResponse breaks, see docs.customer_statement and audit.diff.\n'
    + 'Plain words, numbers like 12.500 and file names like app.ts are not names.';
  assert.deepEqual(focusFromText(text), ['week_sheet', 'csvResponse', 'customer_statement', 'diff']);
  assert.deepEqual(parseFocus('week_sheet, csvResponse  Week_Sheet x'), ['week_sheet', 'csvResponse']);
});

test('plain task words match names only', () => {
  const r = pack(['wages.py'], { root: dir, budget: 600, names: ['weekly', 'csv'] });
  assert.ok(r.text.includes('(focused on weekly, csv: 2 of 34 functions whole'), r.text);
  assert.ok(r.text.includes('    return "\\n".join(lines)'));
  assert.equal(sha(r.text), '7323dd69b354610d');
  const t = pack(['wages.service.ts'], { root: dir, budget: 500, names: ['csv'] }).text;
  assert.ok(t.includes("  weeklyCsv(sep = ','): string {\n    return this.rows"));
  const linesOnly = pack(['wages.py'], { root: dir, budget: 600, names: ['lines'] });   // only in a body, never a name
  assert.ok(linesOnly.text.includes('--focus matched nothing here'));
  assert.deepEqual(plainWords('The weekly wages page needs a CSV download again: `week_sheet`', ['week_sheet']),
    ['weekly', 'wages', 'download', 'week', 'sheet']);
  assert.deepEqual(nameParts('weeklyCSVExport'), ['weekly', 'csv', 'export']);
  assert.deepEqual(nameParts('week_sheet2'), ['week', 'sheet', '2']);
});
