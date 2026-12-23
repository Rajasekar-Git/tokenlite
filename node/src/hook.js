// `tokenlite hook`: a Claude Code PreToolUse hook. For a plain, known-noisy Bash command (tests, builds, lint, audit)
// it answers with updatedInput that runs the same command through `tokenlite run --`, so only the trimmed output
// reaches the model. It never decides permissions (no permissionDecision: the normal permission flow still runs),
// never blocks, and fails open: on anything unexpected it prints nothing. Same rules as python/src/tokenlite/hook.py.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SHELL_META = /[|&;<>()`$\\\n\r*?[\]{}!#~]/;              // pipes, redirects, compounds, subshells, globs, expansions
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_.,:/@%+-]*$/;
const SKIP_FLAG = /^(--watch\w*|--help|-h|--version|watch|--ui|serve|dev|start)$/;
const SCRIPT = /^(test|build|lint|e2e|typecheck|check|audit)(:[\w:.-]+)?$/;

// Leading runners that only start the real tool: `npx jest`, `uv run pytest`, `python -m pytest`.
function unwrap(w) {
  for (;;) {
    if (['npx', 'pnpx', 'bunx'].includes(w[0])) { w = w.slice(1); if (w[0] === '--no' || w[0] === '--yes' || w[0] === '-y') w = w.slice(1); continue; }
    if ((w[0] === 'pnpm' || w[0] === 'yarn') && w[1] === 'exec') { w = w.slice(2); continue; }
    if (['uv', 'poetry', 'pipenv', 'hatch', 'pdm'].includes(w[0]) && w[1] === 'run') { w = w.slice(2); continue; }
    if (/^(python3?(\.\d+)?|py)$/.test(w[0]) && w[1] === '-m') { w = w.slice(2); continue; }
    return w;
  }
}

// True when the words name a test runner, build, linter or audit whose output is long and mostly noise.
export function isNoisy(words) {
  if (!words.length || words.some((a) => SKIP_FLAG.test(a) || /json/i.test(a))) return false;
  const w = unwrap(words);
  const [a, b, c] = w;
  if (!a) return false;
  const tool = a.replace(/^\.\//, '');
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(tool)) {
    if (['test', 't', 'audit'].includes(b) || (b === 'run' || b === 'run-script') && SCRIPT.test(c || '')) return true;
    return tool !== 'npm' && ['build', 'lint', 'typecheck'].includes(b);
  }
  if (['jest', 'vitest', 'mocha', 'karma', 'tsc', 'eslint', 'pytest', 'py.test', 'tox', 'nox', 'flake8', 'pylint', 'mypy', 'unittest'].includes(tool)) return true;
  if (tool === 'ruff') return b === 'check' || b === undefined;
  if (tool === 'ng') return ['test', 't', 'build', 'b', 'lint', 'e2e'].includes(b);
  if (tool === 'go') return ['test', 'build', 'vet'].includes(b);
  if (tool === 'cargo') return ['test', 'build', 'check', 'clippy'].includes(b);
  if (['mvn', 'mvnw'].includes(tool)) return w.slice(1).some((x) => ['test', 'package', 'verify', 'install', 'compile'].includes(x));
  if (['gradle', 'gradlew'].includes(tool)) return w.slice(1).some((x) => ['test', 'build', 'check', 'assemble'].includes(x));
  if (tool === 'make') return ['test', 'build', 'lint', 'check'].includes(b);
  if (tool === 'dotnet') return ['test', 'build'].includes(b);
  return false;
}

// Splits a plain command into words. Returns null for anything a shell would treat specially
// (pipes, redirects, &&, ;, subshells, variables, globs, quotes), so those commands are left alone.
export function plainWords(cmd) {
  if (typeof cmd !== 'string' || !cmd.trim() || SHELL_META.test(cmd) || /["']/.test(cmd)) return null;
  return cmd.trim().split(/[ \t]+/);
}

// Deny and ask rules are matched against the command the hook returns. A rule written for `npm test` does not match
// `tokenlite run -- npm test`, so if any Bash deny/ask rule could concern this program, leave the command untouched.
function settingsFiles(cwd, home) {
  const proj = [cwd, process.env.CLAUDE_PROJECT_DIR].filter(Boolean);
  return [
    path.join(home, '.claude', 'settings.json'),
    ...proj.flatMap((d) => [path.join(d, '.claude', 'settings.json'), path.join(d, '.claude', 'settings.local.json')]),
    '/Library/Application Support/ClaudeCode/managed-settings.json',
    '/etc/claude-code/managed-settings.json',
    'C:\\Program Files\\ClaudeCode\\managed-settings.json',
  ];
}

export function guardedByRules(words, files) {
  const programs = new Set([words[0], unwrap(words)[0]].filter(Boolean).map((p) => p.replace(/^\.\//, '')));
  for (const f of files) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }       // missing file: no rules there
    let rules;
    try { const p = JSON.parse(text).permissions || {}; rules = [...(p.deny || []), ...(p.ask || [])]; } catch { return true; }
    for (const r of rules) {
      if (typeof r !== 'string') return true;
      if (r === 'Bash' || r === 'Bash(*)') return true;
      const m = /^Bash\((.*)\)$/s.exec(r);
      if (!m) continue;
      const first = m[1].trim().split(/[ \t:]/)[0].replace(/^\.\//, '');
      if (!first || /[*?]/.test(first) || programs.has(first) || first === 'tokenlite') return true;
    }
  }
  return false;
}

// The hook's whole job: hook JSON in, hook JSON out ('' = no opinion, Claude Code carries on as usual).
export function rewrite(input, { cwd = process.cwd(), home = os.homedir(), via = '', files } = {}) {
  try {
    const data = JSON.parse(input);
    if (!data || typeof data !== 'object' || data.tool_name !== 'Bash') return '';
    if (data.hook_event_name !== undefined && data.hook_event_name !== 'PreToolUse') return '';
    const ti = data.tool_input;
    if (!ti || typeof ti !== 'object' || Array.isArray(ti) || ti.run_in_background === true) return '';
    const words = plainWords(ti.command);
    if (!words) return '';
    let i = 0;
    while (i < words.length && ENV_ASSIGN.test(words[i])) i++;
    const cmd = words.slice(i);
    if (!cmd.length || cmd[0] === 'tokenlite' || unwrap(cmd)[0] === 'tokenlite' || !isNoisy(cmd)) return '';
    if (guardedByRules(cmd, files || settingsFiles(typeof data.cwd === 'string' ? data.cwd : cwd, home))) return '';
    const prefix = via === 'npx' ? 'npx --no tokenlite' : 'tokenlite';
    const command = [...words.slice(0, i), prefix, 'run', '--', ...cmd].join(' ');
    return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...ti, command } } });
  } catch {
    return '';
  }
}
