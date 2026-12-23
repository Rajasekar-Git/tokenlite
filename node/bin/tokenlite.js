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
import readline from 'node:readline';
import { rewrite } from '../src/hook.js';
import { runCommand, runEnv, whichWin } from '../src/run.js';
import { askpassMain } from '../src/askpass.js';
import { planSetup, planUndo, applySteps, setupReport, stepLines } from '../src/setup.js';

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
  tokenlite setup             one command per project: finds your stack, test/build/lint commands and AI tools,
                              and sets each of them up  [--yes, --undo]
  tokenlite init              one-time per project: tell AI tools what to skip and to answer briefly
                              [--auto] also add the Claude Code hook that trims noisy commands
  tokenlite run -- <cmd...>   run a command, print only the part of its output that matters, keep its exit code
  <cmd> | tokenlite trim      shrink a build/test log to the errors that matter (groups repeats)
  tokenlite map [folder]      one-page map of files, classes and functions, instead of opening them all
  tokenlite pack <paths>      bundle just the files a task needs, comments stripped  [--budget=8000]
                              [--focus=name,word | --focus-from=task.md] keep those functions whole
  tokenlite diff              compact staged diff: no lockfiles, build output or whitespace  [--all, --base=main]
  tokenlite count [paths]     how many tokens these files would cost an AI
  npm audit --json | tokenlite audit   vulnerable packages: safe fixes vs breaking (major) upgrades
  tokenlite sonar issues.json          Sonar issues grouped by rule, worst first  [--min=critical]
  tokenlite stats             tokens saved this week
  tokenlite hook              (for Claude Code) PreToolUse hook: sends noisy Bash commands through tokenlite run
  tokenlite askpass [prompt]  (for sudo -A, git, ssh) asks you for a password in a dialog; the AI never sees it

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


// Where `tokenlite` can be started from: on PATH (global npm, pip, pipx) or only from this project's node_modules.
function onPath(name) {
  if (process.platform === 'win32') return !!whichWin(name);
  return (process.env.PATH || '').split(path.delimiter).filter(Boolean).some((d) => {
    try { fs.accessSync(path.join(d, name), fs.constants.X_OK); return fs.statSync(path.join(d, name)).isFile(); } catch { return false; }
  });
}
function detectVia(root) {
  const v = opt('via', null);
  if (v !== null) return { via: v === 'npx' ? 'npx' : '', warn: false };
  if (onPath('tokenlite')) return { via: '', warn: false };
  if (fs.existsSync(path.join(root, 'node_modules', '.bin', 'tokenlite'))) return { via: 'npx', warn: false };
  return { via: '', warn: true };
}
const NOT_ON_PATH = 'Note: `tokenlite` is not on PATH here. Install it (npm i -g tokenlite, or pipx install tokenlite) so the hook and the\n'
  + 'commands work. Until then the hook fails harmlessly and commands run as usual.';
const askYes = (q) => new Promise((resolve) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(q, (a) => { rl.close(); resolve(/^y(es)?$/i.test(a.trim())); });
});

async function setup() {
  const root = process.cwd(), undo = flag('--undo');
  const { via, warn } = detectVia(root);
  const plan = undo ? planUndo(root) : planSetup(root, { via });
  if (undo) {
    const lines = stepLines(root, plan.steps);
    console.log(['tokenlite setup --undo', '', 'Plan:', ...(lines.length ? lines : ['  nothing to remove'])].join('\n'));
  } else console.log(`tokenlite setup\n\n${setupReport(root, plan)}`);
  if (!plan.steps.some((s) => s.changed)) return;
  if (!flag('--yes')) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return console.log(`\nNothing written (no terminal to ask). Run  tokenlite setup${undo ? ' --undo' : ''} --yes  to apply.`);
    if (!(await askYes('\nApply? [y/N] '))) return console.log('Nothing written.');
  }
  applySteps(root, plan.steps, plan.dirs || []);
  console.log(undo ? '\nDone: everything setup added is removed.' : '\nDone. Commit these files so your whole team gets them.');
  if (!undo && warn) console.log(`\n${NOT_ON_PATH}`);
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
    case 'setup': return setup();
    case 'run': {
      const i = process.argv.indexOf('--');
      const argv = i >= 0 ? process.argv.slice(i + 1) : rest;
      if (!argv.length) { process.exitCode = 2; return console.error('Usage: tokenlite run -- <command> [args...]   e.g.  tokenlite run -- npm test'); }
      const r = await runCommand(argv, { env: runEnv(argv) });
      if (r.missing) { process.exitCode = 127; return console.error(`tokenlite: command not found: ${argv[0]}`); }
      if (r.output) {
        const t = trimLog(r.output);
        process.stdout.write(t.text.endsWith('\n') ? t.text : t.text + '\n');
        if (t.after < t.before) {
          record('run', t.before, t.after);
          console.error(`\n[tokenlite] ${saved(t)}. Run the command without tokenlite to see all of it.`);
        }
      }
      process.exitCode = r.code;
      return;
    }
    case 'hook': {                                       // fails open: any problem means no output and exit 0
      try { const out = rewrite(await readStdin(), { via: opt('via', '') }); if (out) process.stdout.write(out + '\n'); } catch { /* allow untouched */ }
      process.exitCode = 0;
      return;
    }
    case 'askpass': { process.exitCode = askpassMain(rest); return; }
    case 'init': {
      const auto = flag('--auto');
      const steps = plan(process.cwd(), { auto, via: auto ? detectVia(process.cwd()).via : '' });
      const dry = flag('--dry-run');
      if (!dry) apply(steps);
      for (const st of steps) console.log(`${st.changed ? (dry ? 'would update' : st.old == null ? 'created' : 'updated') : 'unchanged'}  ${path.relative(process.cwd(), st.file)}${st.note ? '  (' + st.note + ')' : ''}`);
      console.log(dry ? '\nDry run: nothing written.' : '\nDone. Commit these files so your whole team gets them.');
      if (auto && detectVia(process.cwd()).warn) console.log(`\n${NOT_ON_PATH}`);
      return;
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
