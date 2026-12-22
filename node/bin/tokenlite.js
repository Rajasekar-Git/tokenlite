#!/usr/bin/env node
// tokenlite: a free local helper that saves paid-AI tokens. Everything runs on this machine.
// No network access at all, no model, no extra packages: plain `npm i tokenlite` is the whole install.
import fs from 'node:fs';
import path from 'node:path';
import { trimLog, estimateTokens } from '../src/trim.js';
import { record, summary } from '../src/stats.js';
import { buildMap } from '../src/map.js';
import { pack } from '../src/pack.js';
import { parseFocus, focusFromText, plainWords } from '../src/focus.js';
import { compactDiff } from '../src/diff.js';
import { plan, apply } from '../src/init.js';
import { listFiles, readText } from '../src/files.js';
import { compactAudit } from '../src/audit.js';
import { compactSonar } from '../src/sonar.js';
import { execFileSync } from 'node:child_process';

const execGit = (a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version;
const [cmd, ...rest] = process.argv.slice(2);
const flag = (f) => rest.includes(f);
const args = rest.filter((a) => !a.startsWith('--'));
const opt = (name, def) => { const a = rest.find((x) => x.startsWith(`--${name}=`)); return a ? a.split('=')[1] : def; };
const saved = (r) => `~${r.before} -> ~${r.after} tokens (${r.before ? Math.max(0, Math.round((1 - r.after / r.before) * 100)) : 0}% smaller)`;

const readStdin = async () => {
  if (process.stdin.isTTY) return '';
  process.stdin.setEncoding('utf8');                     // decode across chunks, so split UTF-8 characters stay whole
  let s = ''; for await (const c of process.stdin) s += c; return s;
};

const HELP = `tokenlite ${VERSION}: free local helper that saves paid-AI tokens

  tokenlite doctor            check that everything works on this machine (and is not blocked)
  tokenlite init              one-time per project: tell AI tools what to skip and to answer briefly
  <cmd> | tokenlite trim      shrink a build/test log to the errors that matter (groups repeats)
  tokenlite map [folder]      one-page map of files, classes and functions, instead of opening them all
  tokenlite pack <paths>      bundle just the files a task needs, comments stripped  [--budget=8000]
                              [--focus=name,word | --focus-from=task.md] keep those functions whole
  tokenlite diff              compact staged diff: no lockfiles, build output or whitespace  [--all, --base=main]
  tokenlite count [paths]     how many tokens these files would cost an AI
  npm audit --json | tokenlite audit   vulnerable packages: safe fixes vs breaking (major) upgrades
  tokenlite sonar issues.json          Sonar issues grouped by rule, worst first  [--min=critical]
  tokenlite stats             tokens saved this week

Nothing is sent anywhere. Your code and your AI keys never leave this machine.`;

function doctor() {
  const rows = [];
  const add = (name, ok, info) => rows.push({ name, ok, info });
  const major = +process.versions.node.split('.')[0];
  add('Node.js 20 or newer', major >= 20, process.versions.node);
  add('Log trimming', trimLog('ok\nError: x\n').after > 0, 'built in');
  let git = false;
  try { git = /git version/.test(execGit(['--version'])); } catch { /* not installed */ }
  add('git (for map, count and diff in repos)', git ? true : 'optional', git ? 'found' : 'not found: map and count still work by walking folders; diff needs git');
  if (flag('--json')) return console.log(JSON.stringify({ version: VERSION, platform: `${process.platform}-${process.arch}`, checks: rows }, null, 2));
  console.log(`tokenlite ${VERSION} on ${process.platform}-${process.arch}\n`);
  for (const r of rows) console.log(`${r.ok === 'optional' ? 'SKIP' : r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info ? `  (${r.info})` : ''}`);
  const bad = rows.filter((r) => !r.ok).length;
  console.log(bad ? `\n${bad} check(s) failed.` : '\nReady. No downloads, no network, nothing leaves this machine.');
  process.exitCode = bad ? 1 : 0;
}

async function main() {
  switch (cmd) {
    case 'doctor': return doctor();
    case 'trim': {
      const input = args[0] ? fs.readFileSync(args[0], 'utf8') : await readStdin();
      if (!input) return console.error('Pipe a log in, e.g.:  npm test 2>&1 | tokenlite trim');
      const r = trimLog(input);
      record('trim', r.before, r.after);
      console.log(r.text);
      return console.error(`\n[tokenlite] ${saved(r)}`);
    }
    case 'init': {
      const steps = plan();
      const dry = flag('--dry-run');
      if (!dry) apply(steps);
      for (const st of steps) console.log(`${st.changed ? (dry ? 'would update' : st.old == null ? 'created' : 'updated') : 'unchanged'}  ${path.relative(process.cwd(), st.file)}${st.note ? '  (' + st.note + ')' : ''}`);
      return console.log(dry ? '\nDry run: nothing written.' : '\nDone. Commit these files so your whole team gets them.');
    }
    case 'map': {
      const r = buildMap(args.length ? args : ['.'], { maxTokens: +opt('max', 2000) });
      if (!r.files) {
        const tops = {};
        for (const f of listFiles(['.'])) if (/\.(tsx?|jsx?|mjs|py)$/.test(f) && f.includes('/')) tops[f.split('/')[0]] = (tops[f.split('/')[0]] || 0) + 1;
        const list = Object.entries(tops).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([d, n]) => `  tokenlite map ${d}    (${n} code files)`);
        return console.error(`No TypeScript, JavaScript or Python files under ${args.join(' ') || 'this folder'}.` + (list.length ? `\nTry one of these:\n${list.join('\n')}` : ''));
      }
      record('map', r.before, r.after);
      console.log(r.text);
      if (r.after >= r.before) return console.error(`\n[tokenlite] These files are already small (~${r.before} tokens): just read them.`);
      return console.error(`\n[tokenlite] ${r.files} file${r.files === 1 ? '' : 's'} mapped. Reading them all: ${saved(r)}`);
    }
    case 'pack': {
      let focus = parseFocus(opt('focus', '')), names = [];
      if (opt('focus-from', null)) {
        const task = fs.readFileSync(opt('focus-from', null), 'utf8');
        focus = parseFocus([...focus, ...focusFromText(task)].join(' '));
        names = plainWords(task, focus);
      }
      const r = pack(args, { budget: +opt('budget', 8000), focus, names });
      record('pack', r.before, r.after);
      console.log(r.text);
      return console.error(`\n[tokenlite] ${r.included} of ${r.files} files packed: ${saved(r)}`);
    }
    case 'diff': {
      const r = compactDiff({ staged: !flag('--all'), base: opt('base', null) });
      if (!r.files) return console.error(flag('--all') ? 'No changes.' : 'Nothing staged. Run  git add  first, or use  tokenlite diff --all');
      record('diff', r.before, r.after);
      console.log(r.text);
      return console.error(`\n[tokenlite] ${r.files} files, ${r.dropped} left out: ${saved(r)}`);
    }
    case 'count': {
      const files = listFiles(args.length ? args : ['.']);
      const sizes = files.map((f) => [f, Math.ceil((readText(f)?.length || 0) / 4)]).sort((a, b) => b[1] - a[1]);
      const total = sizes.reduce((n, [, t]) => n + t, 0);
      const dirs = {};
      for (const [f, t] of sizes) { const d = f.split('/').slice(0, -1).slice(0, 2).join('/') || '.'; dirs[d] = (dirs[d] || 0) + t; }
      console.log('By folder:');
      for (const [d, t] of Object.entries(dirs).sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`${String(t).padStart(8)}  ${d === '.' ? '(top level)' : d + '/'}`);
      console.log('\nBiggest files:');
      for (const [f, t] of sizes.slice(0, 10)) console.log(`${String(t).padStart(8)}  ${f}`);
      if (sizes.length > 10) console.log(`          ... ${sizes.length - 10} more files`);
      return console.log(`\n~${total} tokens in ${files.length} files (node_modules, build output, lockfiles and binaries not counted).`);
    }
    case 'audit': {
      const input = args[0] ? fs.readFileSync(args[0], 'utf8') : await readStdin();
      if (!input.trim()) return console.error('Pipe npm audit in:  npm audit --json | tokenlite audit');
      const r = compactAudit(input);
      record('audit', r.before, r.after);
      console.log(r.text);
      return console.error(`\n[tokenlite] ${saved(r)}`);
    }
    case 'sonar': {
      const input = args.length ? args.map((f) => fs.readFileSync(f, 'utf8')).join('\n') : await readStdin();
      if (!input.trim()) return console.error('Give the Sonar JSON (web API api/issues/search):  tokenlite sonar issues.json');
      const r = compactSonar(input, { min: opt('min', null), maxRules: +opt('max', 30) });
      record('sonar', r.before, r.after);
      console.log(r.text);
      return console.error(`\n[tokenlite] ${saved(r)}`);
    }
    case 'stats': {
      const s = summary(7);
      return console.log(`Last 7 days: ${s.count} uses, ~${s.saved} tokens saved.`);
    }
    case '--version': case '-v': return console.log(VERSION);
    default: return console.log(HELP);
  }
}

main().catch((e) => { console.error('tokenlite: ' + e.message); process.exitCode = 1; });
