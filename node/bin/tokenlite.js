#!/usr/bin/env node
// tokenlite: a free local helper that saves paid-AI tokens. Everything runs on this machine.
// Network is used only by `setup` (one pinned model file from huggingface.co) and the reachability check in `doctor`.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { trimLog, estimateTokens } from '../src/trim.js';
import { record, summary } from '../src/stats.js';
import { MODEL, modelPath } from '../src/paths.js';
import { hasModel, download, loadEngine, ask } from '../src/model.js';
import { buildMap } from '../src/map.js';
import { pack } from '../src/pack.js';
import { compactDiff } from '../src/diff.js';
import { plan, apply } from '../src/init.js';
import { listFiles, readText } from '../src/files.js';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version;
const [cmd, ...rest] = process.argv.slice(2);
const flag = (f) => rest.includes(f);
const args = rest.filter((a) => !a.startsWith('--'));
const opt = (name, def) => { const a = rest.find((x) => x.startsWith(`--${name}=`)); return a ? a.split('=')[1] : def; };
const saved = (r) => `~${r.before} -> ~${r.after} tokens (${r.before ? Math.max(0, Math.round((1 - r.after / r.before) * 100)) : 0}% smaller)`;

const readStdin = async () => {
  if (process.stdin.isTTY) return '';
  let s = ''; for await (const c of process.stdin) s += c; return s;
};

const HELP = `tokenlite ${VERSION}: free local helper that saves paid-AI tokens

  tokenlite doctor            check that everything works on this machine (and is not blocked)
  tokenlite setup             download the small local model once (${Math.round(MODEL.size / 1e6)} MB, checksum-pinned)
  tokenlite init              one-time per project: tell AI tools what to skip and to answer briefly
  <cmd> | tokenlite trim      shrink a build/test log to the errors that matter (groups repeats)
  tokenlite map [folder]      one-page map of files, classes and functions, instead of opening them all
  tokenlite pack <paths>      bundle just the files a task needs, comments stripped  [--budget=8000]
  tokenlite diff              compact staged diff: no lockfiles, build output or whitespace  [--all, --base=main]
  tokenlite count [paths]     how many tokens these files would cost an AI
  tokenlite stats             tokens saved this week

  With the optional local model (tokenlite setup):
  tokenlite ask "question"    ask the local model (free, offline)
  tokenlite commit-msg        write a commit message for your staged changes, locally

Nothing is sent anywhere. Your code and your AI keys never leave this machine.`;

async function doctor() {
  const rows = [];
  const add = (name, ok, info) => rows.push({ name, ok, info });
  const major = +process.versions.node.split('.')[0];
  add('Node.js 20 or newer', major >= 20, process.versions.node);
  add('Log trimming (no model needed)', trimLog('ok\nError: x\n').after > 0, 'built in');
  let engine = false;
  try {
    const { llama } = await loadEngine();
    engine = true;
    add('Local engine (node-llama-cpp)', true, `GPU: ${llama.gpu || 'none, CPU only'}`);
  } catch (e) { add('Local engine (node-llama-cpp)', false, e.message.slice(0, 120)); }
  if (!hasModel()) {
    try {
      const r = await fetch(MODEL.url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(15000) });
      add('Model download reachable (huggingface.co)', r.ok ? true : 'optional', r.ok ? 'reachable; run  tokenlite setup' : `HTTP ${r.status}`);
    } catch (e) {
      add('Model download reachable (huggingface.co)', 'optional', `blocked or offline (${e.cause?.code || e.message}). `
        + 'On a work network this is usually company policy: ask IT, do not work around it. Everything except ask/commit-msg works without the model');
    }
  } else add('Local model', true, modelPath());
  if (engine && hasModel()) {
    const t = Date.now();
    try {
      const a = await ask('Reply with the single word: ready', { maxTokens: 8 });
      add('Local answer', /ready/i.test(a), `${((Date.now() - t) / 1000).toFixed(1)} s`);
    } catch (e) { add('Local answer', false, e.message.slice(0, 120)); }
  }
  if (flag('--json')) return console.log(JSON.stringify({ version: VERSION, platform: `${process.platform}-${process.arch}`, checks: rows }, null, 2));
  console.log(`tokenlite ${VERSION} on ${process.platform}-${process.arch}\n`);
  for (const r of rows) console.log(`${r.ok === 'optional' ? 'SKIP' : r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info ? `  (${r.info})` : ''}`);
  const bad = rows.filter((r) => !r.ok).length;
  const skip = rows.filter((r) => r.ok === 'optional').length;
  console.log(bad ? `\n${bad} check(s) failed. trim, map, pack, diff, count and init still work without the model.`
    : skip ? '\nReady. The optional local model is not available here; everything else works.' : '\nAll good.');
  process.exitCode = bad ? 1 : 0;
}

async function main() {
  switch (cmd) {
    case 'doctor': return doctor();
    case 'setup': {
      if (hasModel()) return console.log('Model already installed: ' + modelPath());
      console.log(`Downloading ${MODEL.name}, ${Math.round(MODEL.size / 1e6)} MB, from huggingface.co ...`);
      let lastPct = -1;
      await download((got, total) => {
        const p = Math.floor((got / total) * 100);
        if (p !== lastPct && p % 5 === 0) { lastPct = p; process.stdout.write(`\r${p}%`); }
      });
      return console.log('\nVerified (SHA-256) and installed. Try:  tokenlite doctor');
    }
    case 'trim': {
      const input = args[0] ? fs.readFileSync(args[0], 'utf8') : await readStdin();
      if (!input) return console.error('Pipe a log in, e.g.:  npm test 2>&1 | tokenlite trim');
      const r = trimLog(input);
      record('trim', r.before, r.after);
      console.log(r.text);
      return console.error(`\n[tokenlite] ${saved(r)}`);
    }
    case 'ask': {
      const q = args.join(' ') || (await readStdin());
      if (!q) return console.error('Usage: tokenlite ask "your question"');
      const a = await ask(q);
      record('local', estimateTokens(q) + estimateTokens(a), 0);
      return console.log(a);
    }
    case 'commit-msg': {
      const diff = execFileSync('git', ['diff', '--staged'], { encoding: 'utf8', maxBuffer: 20e6 });
      if (!diff.trim()) return console.error('Nothing staged. Run  git add  first.');
      const a = await ask('Write a one-line conventional commit message (max 72 chars) for this diff. Reply with the message only.\n\n' + diff.slice(0, 12000), { maxTokens: 40 });
      record('local', estimateTokens(diff.slice(0, 12000)) + estimateTokens(a), 0);
      return console.log(a.trim().split('\n')[0]);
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
      return console.error(`\n[tokenlite] ${r.files} files mapped. Reading them all: ${saved(r)}`);
    }
    case 'pack': {
      const r = pack(args, { budget: +opt('budget', 8000) });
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
    case 'stats': {
      const s = summary(7);
      return console.log(`Last 7 days: ${s.count} uses, ~${s.saved} tokens trimmed, ~${s.local} tokens of work done locally (free).`);
    }
    case '--version': case '-v': return console.log(VERSION);
    default: return console.log(HELP);
  }
}

main().catch((e) => { console.error('tokenlite: ' + e.message); process.exitCode = 1; });
