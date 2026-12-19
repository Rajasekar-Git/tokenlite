import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactAudit } from '../src/audit.js';
import { compactSonar } from '../src/sonar.js';

const adv = (title, id) => ({ title, url: `https://github.com/advisories/${id}`, severity: 'high' });
export const AUDIT = JSON.stringify({
  auditReportVersion: 2,
  vulnerabilities: {
    lodash: { name: 'lodash', severity: 'high', isDirect: false, via: [adv('Prototype Pollution in lodash', 'GHSA-1'), adv('lodash has Code Injection', 'GHSA-2')], range: '<4.17.21', fixAvailable: true },
    express: { name: 'express', severity: 'high', isDirect: true, via: ['body-parser'], range: '4.0.0 - 4.21.0', fixAvailable: { name: 'express', version: '4.21.2', isSemVerMajor: false } },
    tar: { name: 'tar', severity: 'critical', isDirect: false, via: [adv('Arbitrary File Overwrite', 'GHSA-3')], range: '<=6.2.0', fixAvailable: { name: '@angular/cli', version: '18.0.0', isSemVerMajor: true } },
    glob: { name: 'glob', severity: 'moderate', isDirect: false, via: [adv('ReDoS in glob', 'GHSA-4')], range: '<9', fixAvailable: { name: '@angular/cli', version: '18.0.0', isSemVerMajor: true } },
    karma: { name: 'karma', severity: 'moderate', isDirect: true, via: ['glob'], range: '*', fixAvailable: false },
  },
  metadata: { vulnerabilities: { info: 0, low: 0, moderate: 2, high: 2, critical: 1, total: 5 } },
}, null, 2);

test('audit splits safe fixes, major upgrades and no fix', () => {
  const r = compactAudit(AUDIT);
  assert.match(r.text, /5 vulnerable packages \(1 critical, 2 high, 2 moderate\)/);
  assert.match(r.text, /Safe to fix[\s\S]*lodash <4\.17\.21  Prototype Pollution in lodash \(\+1 more\)  \[indirect\]/);
  assert.match(r.text, /express .*through body-parser  \[direct\]/);
  assert.match(r.text, /MAJOR upgrade[\s\S]*upgrade @angular\/cli@18\.0\.0 fixes 2 packages, incl\. critical tar/);
  assert.match(r.text, /Never npm audit fix --force/);
  assert.match(r.text, /No fix released yet[\s\S]*karma/);
  assert.equal(r.safe, 2); assert.equal(r.major, 2); assert.equal(r.none, 1);
});

test('audit explains bad input', () => {
  assert.throws(() => compactAudit('found 0 vulnerabilities'), /npm audit --json \| tokenlite audit/);
  assert.match(compactAudit(JSON.stringify({ vulnerabilities: {}, metadata: { vulnerabilities: { total: 0 } } })).text, /Nothing to fix/);
});

const issue = (rule, severity, file, line, message, extra = {}) => ({ rule, severity, component: `shop:${file}`, line, message, type: 'CODE_SMELL', status: 'OPEN', ...extra });
const page1 = { total: 5, issues: [
  issue('typescript:S3776', 'CRITICAL', 'src/app/cart.ts', 40, 'Refactor this function to reduce its Cognitive Complexity from 22 to the 15 allowed.'),
  issue('typescript:S3776', 'CRITICAL', 'src/app/order.ts', 12, 'Refactor this function to reduce its Cognitive Complexity from 18 to the 15 allowed.'),
  issue('typescript:S1854', 'MAJOR', 'src/app/cart.ts', 7, 'Remove this useless assignment to variable "x".'),
  issue('typescript:S2068', 'BLOCKER', 'src/env.ts', 3, 'Review this potentially hard-coded password.', { type: 'VULNERABILITY' }),
  issue('typescript:S1128', 'MINOR', 'src/app/a.ts', 1, 'Remove this unused import.', { status: 'CLOSED', resolution: 'FIXED' }),
] };
const page2 = { total: 1, issues: [issue('typescript:S1854', 'MAJOR', 'src/app/order.ts', 9, 'Remove this useless assignment to variable "y".')] };

test('sonar groups open issues by rule, worst first, across pages', () => {
  const r = compactSonar(JSON.stringify(page1, null, 2) + '\n' + JSON.stringify(page2));
  const lines = r.text.split('\n');
  assert.match(lines[0], /Sonar: 5 open issues \(1 BLOCKER, 2 CRITICAL, 2 MAJOR\) in 3 files, 3 rules/);
  assert.match(r.text, /keeps behaviour the same/);
  const order = lines.filter((l) => /^\S/.test(l) && /:S\d+/.test(l)).map((l) => l.split(/\s+/)[1]);
  assert.deepEqual(order, ['typescript:S2068', 'typescript:S3776', 'typescript:S1854']);
  assert.match(r.text, /typescript:S3776 CODE_SMELL \(2×\)[^\n]*\n  src\/app\/cart\.ts:40, src\/app\/order\.ts:12/);
  assert.doesNotMatch(r.text, /S1128/);                       // closed issues are left out
});

test('sonar --min keeps only the worst', () => {
  const r = compactSonar(JSON.stringify(page1), { min: 'critical' });
  assert.doesNotMatch(r.text, /S1854/);
  assert.match(r.text, /3 open issues/);
  assert.throws(() => compactSonar('{"foo": 1}'), /Not Sonar JSON/);
  const noMsg = { issues: [issue('ts:S1', 'MAJOR', 'a.ts', 1, 'A longer message'), issue('ts:S1', 'MAJOR', 'b.ts', 2, undefined)] };
  assert.match(compactSonar(JSON.stringify(noMsg)).text, /\(2×\): A longer message/);   // an issue without a message
});
