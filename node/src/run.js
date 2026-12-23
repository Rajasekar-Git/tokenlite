// `tokenlite run -- <cmd...>`: runs a command (no shell), captures stdout and stderr together, prints the trimmed log
// and exits with the command's own exit code. Same behaviour as python/src/tokenlite/run.py.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HOME, ensure } from './paths.js';

const META = /([()\][%!^"`<>&|;, *?])/g;
const isWin = process.platform === 'win32';

// cmd.exe quoting for .cmd/.bat files (the npm, npx, ng and eslint shims on Windows), as cross-spawn does it.
export function winQuote(arg, doubleEscape = false) {
  let a = String(arg).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  a = `"${a}"`.replace(META, '^$1');
  return doubleEscape ? a.replace(META, '^$1') : a;
}
export function winCmdLine(file, args) {
  const shim = /node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$/i.test(file);
  return [file.replace(META, '^$1'), ...args.map((a) => winQuote(a, shim))].join(' ');
}

// Finds a program the way the Windows shell would (PATH + PATHEXT). Only used on Windows.
export function whichWin(cmd, env = process.env) {
  const exts = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const hasExt = exts.some((e) => cmd.toLowerCase().endsWith(e.toLowerCase()));
  const dirs = /[\\/]/.test(cmd) ? [''] : ['.', ...(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean)];
  for (const d of dirs) {
    for (const e of hasExt ? [''] : exts) {
      const f = d ? path.join(d, cmd + e) : cmd + e;
      try { if (fs.statSync(f).isFile()) return path.resolve(f); } catch { /* next */ }
    }
  }
  return null;
}

// A tiny launcher for `tokenlite askpass`, because SUDO_ASKPASS, GIT_ASKPASS and SSH_ASKPASS must each be one
// executable path. It holds only paths, never a secret. Written to ~/.tokenlite (or TOKENLITE_HOME).
export function askpassShim() {
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'tokenlite.js');
  const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  const file = path.join(HOME, isWin ? 'askpass-node.cmd' : 'askpass-node');
  const body = isWin ? `@"${process.execPath}" "${script}" askpass %*\r\n`
    : `#!/bin/sh\nexec ${q(process.execPath)} ${q(script)} askpass "$@"\n`;
  ensure(HOME);
  let old = null;
  try { old = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
  if (old !== body) fs.writeFileSync(file, body, { mode: 0o700 });
  fs.chmodSync(file, 0o700);
  return file;
}

// Environment for the command. With a person at a terminal (stdin is a TTY) nothing changes: sudo, ssh and git ask on
// the terminal (/dev/tty) as usual. Without one (an AI tool runs it), password prompts go to a dialog on the screen.
// Variables the user already set are kept: they chose that helper on purpose.
export function runEnv(argv, { env = process.env, tty = !!process.stdin.isTTY, shim = askpassShim } = {}) {
  const out = { ...env, TOKENLITE_RUN_CMD: argv.join(' ') };
  if (tty) return out;
  let file;
  try { file = shim(); } catch { return out; }              // cannot write the launcher: leave prompts as they are
  for (const k of ['SUDO_ASKPASS', 'GIT_ASKPASS', 'SSH_ASKPASS']) if (!env[k]) out[k] = file;
  if (!env.SSH_ASKPASS && !env.SSH_ASKPASS_REQUIRE) out.SSH_ASKPASS_REQUIRE = 'force';
  return out;
}

// Runs argv, resolves to { output, code }. Not found: 127. Killed by a signal: 128 + its number.
export function runCommand(argv, { env = process.env, cwd } = {}) {
  return new Promise((resolve) => {
    let file = argv[0], args = argv.slice(1), opts = { env, cwd, stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true };
    if (isWin) {
      const found = whichWin(file, env);
      if (!found) return resolve({ output: '', code: 127, missing: true });
      file = found;
      if (/\.(cmd|bat)$/i.test(found)) {
        args = ['/d', '/s', '/c', `"${winCmdLine(found, argv.slice(1))}"`];
        file = env.ComSpec || env.COMSPEC || 'cmd.exe';
        opts.windowsVerbatimArguments = true;
      }
    }
    const chunks = [];
    let child;
    try { child = spawn(file, args, opts); } catch (e) { return resolve({ output: '', code: e.code === 'EACCES' ? 126 : 127, missing: e.code !== 'EACCES' }); }
    child.stdout.on('data', (c) => chunks.push(c));
    child.stderr.on('data', (c) => chunks.push(c));
    child.on('error', (e) => resolve({ output: '', code: e.code === 'EACCES' ? 126 : 127, missing: e.code !== 'EACCES' }));
    child.on('close', (code, signal) => resolve({
      output: Buffer.concat(chunks).toString('utf8'),
      code: code ?? 128 + (os.constants.signals[signal] || 0),
    }));
  });
}
