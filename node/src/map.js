// A one-page map of the project: each file with its classes, functions and Angular pieces.
// Lets an AI find where things are without opening every file. Pattern-based, no model.
import { listFiles, readText } from './files.js';
import { estimateTokens } from './trim.js';

export const TS = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;
export const PY = /\.py$/i;

function tsSymbols(src) {
  const out = [];
  const kind = /@Component\s*\(\s*\{[^}]*?selector:\s*['"`]([^'"`]+)/s.exec(src);
  const isService = /@Injectable\s*\(/.test(src), isPipe = /@Pipe\s*\(/.test(src), isDirective = /@Directive\s*\(/.test(src);
  const re = /^export\s+(?:default\s+)?(?:abstract\s+)?(?:declare\s+)?(class|interface|type|enum|function\*?|const|let|async\s+function)\s+([A-Za-z_$][\w$]*)/gm;
  let m;
  while ((m = re.exec(src))) {
    const k = m[1].replace(/\s+function/, ' fn').replace('function', 'fn');
    let label = `${k === 'class' ? '' : k + ' '}${m[2]}`;
    if (m[1] === 'class') {
      const tag = kind ? `component <${kind[1]}> ` : isService ? 'service ' : isPipe ? 'pipe ' : isDirective ? 'directive ' : 'class ';
      const body = src.slice(m.index, m.index + 20000);
      const methods = [...body.matchAll(/^\s{2,4}(?:public\s+|async\s+|static\s+)*(?!constructor|if|for|while|switch|return|private|protected)([a-zA-Z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{;]+)?\{/gm)]
        .map((x) => x[1]).filter((x, i, a) => a.indexOf(x) === i).slice(0, 12);
      label = `${tag}${m[2]}${methods.length ? `{${methods.join(',')}}` : ''}`;
    }
    out.push(label.trim());
  }
  return out;
}

function pySymbols(src) {
  const out = [];
  let cls = null;
  for (const line of src.split('\n')) {
    let m;
    if ((m = /^class\s+(\w+)/.exec(line))) { cls = { name: m[1], methods: [] }; if (!m[1].startsWith('_')) out.push(cls); continue; }
    if ((m = /^(?:async\s+)?def\s+(\w+)/.exec(line))) { cls = null; if (!m[1].startsWith('_')) out.push(`def ${m[1]}`); continue; }
    if (cls && (m = /^\s{4}(?:async\s+)?def\s+(\w+)/.exec(line)) && (!m[1].startsWith('_') || m[1] === '__init__')) cls.methods.push(m[1]);
    if (/^\S/.test(line) && !/^(class|def|async|@|#)/.test(line)) cls = null;
  }
  return out.map((s) => (typeof s === 'string' ? s : `class ${s.name}${s.methods.length ? `{${s.methods.slice(0, 12).join(',')}}` : ''}`));
}

const TEST_FILE = /\.(spec|test)\.[cm]?[jt]sx?$|(^|\/)(test_[^/]+|[^/]+_test|conftest)\.py$|\.d\.ts$|(^|\/)(eslint|playwright|vitest|jest|karma|vite|webpack)\.config\.[cm]?[jt]s$/;

// Groups files under their folder so long paths are written once:
//   services/core/query/handlers/
//     base.py: class BaseFilterHandler{predicate}
export function buildMap(targets = ['.'], { maxTokens = 2000, root = process.cwd() } = {}) {
  const files = listFiles(targets, root).filter((f) => (TS.test(f) || PY.test(f)) && !TEST_FILE.test(f));
  const entries = [];
  let rawTokens = 0, empty = 0;
  for (const f of files) {
    const src = readText(f, root);
    if (src == null) continue;
    rawTokens += estimateTokens(src);
    const syms = TS.test(f) ? tsSymbols(src) : pySymbols(src);
    if (!syms.length) { empty++; continue; }                 // __init__.py, re-export barrels, configs: nothing to find there
    const i = f.lastIndexOf('/');
    entries.push({ dir: i < 0 ? '' : f.slice(0, i + 1), line: `${f.slice(i + 1)}: ${syms.join('; ')}` });
  }
  const render = (list) => {
    const out = [];
    let dir = null;
    for (const e of list) {
      if (e.dir !== dir) { out.push(e.dir || './'); dir = e.dir; }
      out.push('  ' + e.line);
    }
    return out.join('\n');
  };
  let shown = entries.length, text = render(entries);
  while (estimateTokens(text) > maxTokens && shown) text = render(entries.slice(0, --shown));
  const notes = [];
  if (shown < entries.length) {
    const rest = entries.slice(shown);
    const dirs = {};
    for (const e of rest) { const d = e.dir.split('/').slice(0, Math.max(2, (targets[0] || '').split('/').filter(Boolean).length + 1)).join('/'); dirs[d] = (dirs[d] || 0) + 1; }
    const tips = Object.entries(dirs).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([d, n]) => `tokenlite map ${d} (${n})`);
    notes.push(`... ${rest.length} more files over the ${maxTokens}-token limit. Narrow it: ${tips.join(', ')}; or raise --max`);
  }
  if (empty) notes.push(`(${empty} file${empty === 1 ? "" : "s"} with nothing to list, like __init__.py, not shown)`);
  if (notes.length) text += '\n' + notes.join('\n');
  return { text, files: files.length, before: rawTokens, after: estimateTokens(text) };
}
