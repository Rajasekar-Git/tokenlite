#!/usr/bin/env node
// tokenlite: a free local helper that saves paid-AI tokens. Everything runs on this machine.
// Network is used only by `setup` (one pinned model file from huggingface.co) and the reachability check in `doctor`.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { trimLog, estimateTokens } from '../src/trim.js';
import { record, summary } from '../src/stats.js';
import { MODEL, modelPath } from '../src/paths.js';
import { hasModel, download, loadEngine, ask } from '../src/model.js';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version;
const [cmd, ...rest] = process.argv.slice(2);
const flag = (f) => rest.includes(f);
const args = rest.filter((a) => !a.startsWith('--'));

const readStdin = async () => {
  if (process.stdin.isTTY) return '';
  let s = ''; for await (const c of process.stdin) s += c; return s;
};

const HELP = `tokenlite ${VERSION}: free local helper that saves paid-AI tokens

  tokenlite doctor            check that everything works on this machine (and is not blocked)
  tokenlite setup             download the small local model once (${Math.round(MODEL.size / 1e6)} MB, checksum-pinned)
  <cmd> | tokenlite trim      shrink a build/test log to the parts that matter, before you paste it to an AI
  tokenlite ask "question"    ask the local model (free, offline)
  tokenlite commit-msg        write a commit message for your staged changes, locally
  tokenlite stats             tokens saved this week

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
      add('Model download reachable (huggingface.co)', r.ok, r.ok ? 'reachable; run  tokenlite setup' : `HTTP ${r.status}`);
    } catch (e) { add('Model download reachable (huggingface.co)', false, 'blocked or offline: ' + (e.cause?.code || e.message)); }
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
  for (const r of rows) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.info ? `  (${r.info})` : ''}`);
  const bad = rows.filter((r) => !r.ok).length;
  console.log(bad ? `\n${bad} check(s) failed. Trimming still works without the model.` : '\nAll good.');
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
      return console.error(`\n[tokenlite] ~${r.before} -> ~${r.after} tokens (${r.before ? Math.round((1 - r.after / r.before) * 100) : 0}% smaller)`);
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
    case 'stats': {
      const s = summary(7);
      return console.log(`Last 7 days: ${s.count} uses, ~${s.saved} tokens trimmed, ~${s.local} tokens of work done locally (free).`);
    }
    case '--version': case '-v': return console.log(VERSION);
    default: return console.log(HELP);
  }
}

main().catch((e) => { console.error('tokenlite: ' + e.message); process.exitCode = 1; });
