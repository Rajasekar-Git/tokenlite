// Guards trim quality: every fixture must keep the lines that matter and save at least its minimum.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trimLog } from '../src/trim.js';
import { FIXTURES } from './fixtures.js';

for (const [name, f] of Object.entries(FIXTURES)) {
  test(`trim keeps what matters: ${name}`, () => {
    const r = trimLog(f.log);
    for (const re of f.must) assert.match(r.text, re, `${name}: lost ${re}\n---\n${r.text}`);
    const saving = 1 - r.after / r.before;
    assert.ok(saving >= f.minSaving, `${name}: saved ${(saving * 100).toFixed(0)}%, want ${f.minSaving * 100}%\n---\n${r.text}`);
  });
}
