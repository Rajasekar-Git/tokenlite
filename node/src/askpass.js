// `tokenlite askpass [prompt]`: an ASKPASS helper for sudo -A, git and ssh. It shows the operating system's own
// password dialog with the program's prompt and the command that asked (TOKENLITE_RUN_CMD, set by `tokenlite run`),
// prints the answer once on its own stdout (read straight from the pipe by the program that asked), and exits.
// The secret is never written to a file, log, cache or the stats. Cancel: exit 1, nothing on stdout.
// Same behaviour as python/src/tokenlite/askpass.py.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export function dialogText(prompt, env = process.env) {
  const cmd = env.TOKENLITE_RUN_CMD;
  return `${(prompt || '').trim() || 'Password:'}\n\nRequested by: ${cmd || '(a program not started by tokenlite run)'}\n\n`
    + 'The AI tool does not see what you type. Cancel if you did not expect this command.';
}

const onPath = (name, env) => (env.PATH || '').split(path.delimiter).filter(Boolean).some((d) => {
  try { return fs.statSync(path.join(d, name)).isFile(); } catch { return false; }
});

// The fake backend exists only for tests. It needs TOKENLITE_TEST=1 as well, and always says so on stderr.
export function backend(env = process.env, platform = process.platform) {
  if (env.TOKENLITE_ASKPASS_BACKEND === 'fake' && env.TOKENLITE_TEST === '1') return 'fake';
  if (platform === 'darwin') return 'osascript';
  if (platform === 'win32') return 'powershell';
  const gui = env.DISPLAY || env.WAYLAND_DISPLAY;
  if (gui && onPath('zenity', env)) return 'zenity';
  if (gui && onPath('kdialog', env)) return 'kdialog';
  if (onPath('systemd-ask-password', env)) return 'systemd-ask-password';
  return null;
}

// Returns { code, secret } (secret is null when cancelled or failed). The text reaches the dialog as an argument or
// environment variable, never pasted into a script, so quotes in a prompt cannot change what runs.
export function ask(prompt, env = process.env) {
  const text = dialogText(prompt, env);
  const kind = backend(env);
  const run = (file, args, extraEnv = {}) => spawnSync(file, args, { encoding: 'utf8', env: { ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false });
  let r;
  switch (kind) {
    case 'fake':
      process.stderr.write('tokenlite askpass: test backend (TOKENLITE_TEST=1), no dialog shown\n');
      return env.TOKENLITE_ASKPASS_FAKE_ANSWER === undefined ? { code: 1, secret: null } : { code: 0, secret: env.TOKENLITE_ASKPASS_FAKE_ANSWER };
    case 'osascript':
      r = run('osascript', ['-e', 'on run argv', '-e',
        'display dialog (item 1 of argv) default answer "" with hidden answer with title "tokenlite: password requested" with icon caution',
        '-e', 'return text returned of result', '-e', 'end run', text]);
      break;
    case 'powershell':
      r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        '$c = Get-Credential -UserName $env:USERNAME -Message $env:TOKENLITE_ASKPASS_TEXT; if (-not $c) { exit 1 }; '
        + '[Console]::Out.Write($c.GetNetworkCredential().Password + "`n")'], { TOKENLITE_ASKPASS_TEXT: text });
      break;
    case 'zenity': r = run('zenity', ['--entry', '--hide-text', '--title=tokenlite: password requested', `--text=${text}`]); break;
    case 'kdialog': r = run('kdialog', ['--title', 'tokenlite: password requested', '--password', text]); break;
    case 'systemd-ask-password': r = run('systemd-ask-password', [text.split('\n')[0] + ' (for: ' + (env.TOKENLITE_RUN_CMD || 'unknown command') + ')']); break;
    default:
      process.stderr.write('tokenlite askpass: no password dialog found (needs osascript, PowerShell, zenity, kdialog or systemd-ask-password)\n');
      return { code: 1, secret: null };
  }
  if (r.error || r.status !== 0) return { code: 1, secret: null };
  return { code: 0, secret: r.stdout.replace(/\r?\n$/, '') };
}

export function askpassMain(args) {
  const { code, secret } = ask(args.join(' '));
  if (code === 0 && secret !== null) process.stdout.write(secret + '\n');
  return code;
}
