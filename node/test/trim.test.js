import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trimLog } from '../src/trim.js';

test('keeps the error and drops noise', () => {
  const noise = Array.from({ length: 500 }, (_, i) => `compiling module ${i}`).join('\n');
  const log = `${noise}\nsrc/app.ts:12:5 - error TS2322: Type 'string' is not assignable to type 'number'.\n${noise}`;
  const r = trimLog(log);
  assert.match(r.text, /TS2322/);
  assert.ok(r.after < r.before / 10, `expected a big cut, got ${r.before} -> ${r.after}`);
});

test('hides library stack frames and repeats', () => {
  const log = ['Traceback (most recent call last):', '  File "/app/main.py", line 3, in <module>',
    ...Array(20).fill('  File "/usr/lib/python3/site-packages/x.py", line 1, in f'),
    'ValueError: bad input', 'ValueError: bad input', 'ValueError: bad input'].join('\n');
  const r = trimLog(log);
  assert.match(r.text, /main\.py/);
  assert.match(r.text, /library stack frames hidden/);
  assert.match(r.text, /3× ValueError: bad input/);
});

test('a log without errors keeps head and tail', () => {
  const log = Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n');
  const r = trimLog(log);
  assert.match(r.text, /line 0/);
  assert.match(r.text, /line 299/);
  assert.doesNotMatch(r.text, /line 150\n/);
  const short = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
  assert.match(trimLog(short).text, /line 29/);
});
