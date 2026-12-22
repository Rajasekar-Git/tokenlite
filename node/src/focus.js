// pack --focus: when a Python or TypeScript/JavaScript file is over its share of the budget, keep the functions the
// task is about whole and show the rest as one-line signatures, instead of cutting the file's tail off.
// Line-based and pattern-based like the map, no parser. Same output as python/src/tokenlite/focus.py.
import { estimateTokens } from './trim.js';
import { TS, PY } from './map.js';

const IDENT = /[A-Za-z_][A-Za-z0-9_]*/g;
const FILE_EXT = new Set(['py', 'js', 'ts', 'tsx', 'jsx', 'mjs', 'cjs', 'md', 'json', 'html', 'css', 'scss', 'txt', 'csv', 'yml',
  'yaml', 'sh', 'sql', 'pdf', 'png', 'jpg', 'xml', 'toml', 'ini', 'cfg', 'lock', 'log']);

const STOP = new Set(`about above after again against also among another because been before being below between both but
cannot could does doing done down during each either else even every from further gives give have having here
into itself just like made make many might more most much must need needs never only other ours over own please
right same shall should show shows since some still such than that their them then there these they this those
through under until upon very want were what when where which while whose will with within without would your
again added adds work works working page pages wrong fixed true false none null`.split(/\s+/));

// Plain words of 4+ letters from a task text, for name matches only: 'week' finds week(), week_sheet, weekSheet.
export function plainWords(text, skip = []) {
  const seen = new Set(skip.map((w) => w.toLowerCase()));
  return dedupe((text.match(/[A-Za-z]+/g) || []).map((w) => w.toLowerCase()).filter((w) => w.length >= 4 && !STOP.has(w) && !seen.has(w)));
}

// week_sheet -> week, sheet;  weeklyCSVExport -> weekly, csv, export
export const nameParts = (name) => (name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g) || []).map((x) => x.toLowerCase());

const dedupe = (words) => {
  const out = [], seen = new Set();
  for (const w of words) if (!seen.has(w.toLowerCase())) { seen.add(w.toLowerCase()); out.push(w); }
  return out;
};

// 'week_sheet, csvResponse wages' -> ['week_sheet', 'csvResponse', 'wages'] (identifiers, first spelling kept)
export const parseFocus = (s) => dedupe([...(s || '').matchAll(IDENT)].map((m) => m[0]).filter((w) => w.length >= 2));

// Identifiers from a task text: `backticked` names, snake_case, camelCase and the name in module.name.
export function focusFromText(text) {
  const found = [];
  for (const m of text.matchAll(/`([^`\n]+)`/g)) for (const x of m[1].matchAll(IDENT)) found.push([m.index + 1 + x.index, x[0]]);
  for (const m of text.matchAll(IDENT)) {
    const w = m[0];
    if ((/[A-Za-z]/.test(w) && /[A-Za-z0-9]_+[A-Za-z0-9]/.test(w)) || /[a-z][A-Z]/.test(w)) found.push([m.index, w]);
  }
  for (const m of text.matchAll(/(?<![A-Za-z0-9_./])[A-Za-z_][A-Za-z0-9_]*\.([A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_(/])/g)) {
    if (!FILE_EXT.has(m[1].toLowerCase())) found.push([m.index + m[0].length - m[1].length, m[1]]);
  }
  return dedupe(found.sort((a, b) => a[0] - b[0]).map((x) => x[1]).filter((w) => w.length >= 2));
}

// ------------------------------------------------------------------ scanning: bracket depth and strings per line

// For each line: bracket depth and whether a string is open where the line starts, and depth where it ends.
function scanPy(lines) {
  const info = [];
  let depth = 0, q = null;
  for (const line of lines) {
    const start = { depth, open: q !== null };
    let i = 0;
    const n = line.length;
    while (i < n) {
      const c = line[i];
      if (q) {
        if (c === '\\') { i += 2; continue; }
        if (line.startsWith(q, i)) { i += q.length; q = null; continue; }
        i++; continue;
      }
      if (c === '#') break;
      if (c === "'" || c === '"') { q = line.startsWith(c.repeat(3), i) ? c.repeat(3) : c; i += q.length; continue; }
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth = Math.max(0, depth - 1);
      i++;
    }
    if (q && q.length === 1) q = null;                     // an unclosed one-line string ends with its line
    start.end = depth;
    info.push(start);
  }
  return info;
}

function scanJs(lines) {
  const info = [];
  let depth = 0, mode = null;
  for (const line of lines) {
    const start = { depth, open: mode !== null };
    let i = 0, prev = '';
    const n = line.length;
    while (i < n) {
      const c = line[i];
      if (mode === '/*') {
        if (line.startsWith('*/', i)) { mode = null; i += 2; continue; }
        i++; continue;
      }
      if (mode) {
        if (c === '\\') { i += 2; continue; }
        if (c === mode) { mode = null; prev = c; }
        i++; continue;
      }
      if (line.startsWith('//', i)) break;
      if (line.startsWith('/*', i)) { mode = '/*'; i += 2; continue; }
      if (c === "'" || c === '"' || c === '`') { mode = c; i++; continue; }
      if (c === '/' && (prev === '' || '(,=:[!&|?{};'.includes(prev) || /\breturn$/.test(line.slice(0, i).replace(/[ \t]+$/, '')))) {
        let j = i + 1, cls = false;                         // a regex literal: skip to its closing /
        while (j < n) {
          if (line[j] === '\\') { j += 2; continue; }
          if (line[j] === '[') cls = true;
          else if (line[j] === ']') cls = false;
          else if (line[j] === '/' && !cls) break;
          j++;
        }
        if (j < n) { i = j + 1; prev = '/'; continue; }
      }
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth = Math.max(0, depth - 1);
      if (c !== ' ' && c !== '\t') prev = c;
      i++;
    }
    if (mode === "'" || mode === '"') mode = null;
    start.end = depth;
    info.push(start);
  }
  return info;
}

// Index of the first `target` character outside strings and brackets, or -1.
function firstAtDepth0(text, target, py) {
  let depth = 0, q = null, i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (q) {
      if (c === '\\') { i += 2; continue; }
      if (text.startsWith(q, i)) { i += q.length; q = null; continue; }
      i++; continue;
    }
    if (c === "'" || c === '"' || (c === '`' && !py)) {
      q = py && text.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      i += q.length; continue;
    }
    if (c === target && depth === 0) return i;
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth = Math.max(0, depth - 1);
    i++;
  }
  return -1;
}

// ------------------------------------------------------------------ cutting a file into units

const PY_CONT = /^(else|elif|except|finally)\b/;
const JS_CONT = /^(\.|\?|:|\+|-|\*|\/|&|\||>|=>|,|=[^=])/;
const JS_CONT_END = /(=|,|\(|\+|-|\*|&|\||<|\?|:|=>)$/;
const PY_DEF = /^(?:async[ \t]+)?def[ \t]+(\w+)/;
const PY_CLASS = /^class[ \t]+(\w+)/;
const JS_CLASS = /^(?:export[ \t]+)?(?:default[ \t]+)?(?:abstract[ \t]+)?class\b[ \t]*([A-Za-z_$][\w$]*)?/;
const JS_FN = /^(?:export[ \t]+)?(?:default[ \t]+)?(?:async[ \t]+)?function\b[ \t]*\*?[ \t]*([A-Za-z_$][\w$]*)/;
const JS_ARROW = /^(?:export[ \t]+)?(?:const|let|var)[ \t]+([A-Za-z_$][\w$]*)[ \t]*(?::[^=]+)?=[ \t]*(?:async[ \t]+)?(?:function\b|\(|[A-Za-z_$][\w$]*[ \t]*=>)/;
const MODS = '(?:(?:public|private|protected|static|async|readonly|override|abstract|declare|get|set)[ \\t]+)*';
const JS_METHOD = new RegExp('^' + MODS + '\\*?[ \\t]*#?([A-Za-z_$][\\w$]*)[ \\t]*[?!]?[ \\t]*(?:<[^>]*>)?[ \\t]*\\(');
const JS_PROP_FN = new RegExp('^' + MODS + '#?([A-Za-z_$][\\w$]*)[ \\t]*[?!]?[ \\t]*(?::[^=]+)?=[ \\t]*(?:async[ \\t]+)?(?:\\(|[A-Za-z_$][\\w$]*[ \\t]*=>)');
const ASSIGN = /^(?:export[ \t]+)?(?:const|let|var|type|interface|enum)?[ \t]*([A-Za-z_$][\w$]*)/;
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'return', 'catch', 'function', 'new', 'await', 'typeof', 'super']);
const DECOS = /^(@[\w.$]+(?:\([^()]*\))?[ \t]*)+/;

const lstrip = (s) => s.replace(/^[ \t]+/, '');
const rstrip = (s) => s.replace(/[ \t]+$/, '');
const strip = (s) => rstrip(lstrip(s));
const indentOf = (line) => line.length - lstrip(line).length;

// Line numbers in [lo, hi) where a new statement starts at this bracket depth (and indent, for Python).
function starts(lines, info, lo, hi, py, depth, indent) {
  const out = [];
  let last = '';
  for (let j = lo; j < hi; j++) {
    const line = lines[j];
    if (!strip(line)) continue;
    const body = lstrip(line);
    let ok = info[j].depth === depth && !info[j].open;
    if (py) ok = ok && indentOf(line) === indent && !PY_CONT.test(body) && !last.endsWith('\\');
    else ok = ok && !JS_CONT.test(body) && !JS_CONT_END.test(last);
    if (ok) out.push(j);
    last = rstrip(line);
  }
  return out;
}

// A line that is only decorators (the statement they decorate comes next).
function isDeco(line, py) {
  const b = lstrip(line);
  if (!b.startsWith('@')) return false;
  const rest = b.replace(DECOS, '');
  return py || rest === '' || rest[0] === '@' || rest[0] === '(';
}

// [start, end, head] spans; decorator lines join the statement after them (head = its first own line).
function statements(lines, st, hi, py) {
  const out = [];
  let pend = null;
  st.forEach((s, k) => {
    const e = k + 1 < st.length ? st[k + 1] : hi;
    if (isDeco(lines[s], py) && k + 1 < st.length) { if (pend === null) pend = s; return; }
    out.push([pend === null ? s : pend, e, s]);
    pend = null;
  });
  return out;
}

// The statement's text without indent and (JS) decorators written on the same line.
const own = (line, py) => (py ? lstrip(line) : lstrip(line).replace(DECOS, ''));

// Units in file order: header, def, cls, other, end (closing brace of a JS class). null if there is no def/class.
export function segment(lines, py) {
  const info = py ? scanPy(lines) : scanJs(lines);
  const top = statements(lines, starts(lines, info, 0, lines.length, py, 0, 0), lines.length, py);
  const units = [];
  for (const [s, e, h] of top) {
    const body = own(lines[h], py);
    const cm = py ? PY_CLASS.exec(body) : JS_CLASS.exec(body);
    const fm = py ? PY_DEF.exec(body) : (JS_FN.exec(body) || JS_ARROW.exec(body));
    if (cm) addClass(lines, info, py, s, e, h, cm[1] || '', units);
    else if (fm && py && addClass(lines, info, py, s, e, h, fm[1], units, 2)) { /* def register(app): with @app.route handlers inside, split like a class */ }
    else if (fm) units.push({ kind: 'def', name: fm[1], s, e, h, parent: -1 });
    else {
      const am = ASSIGN.exec(body);
      units.push({ kind: 'other', name: am ? am[1] : '', s, e, h, parent: -1 });
    }
  }
  const first = units.findIndex((u) => u.kind === 'def' || u.kind === 'cls');
  if (first < 0) return null;
  for (const u of units.slice(first)) if (u.parent >= 0) u.parent += 1 - first;   // the units before `first` become the header
  return [{ kind: 'header', name: '', s: 0, e: units[first].s, h: 0, parent: -1 }, ...units.slice(first)];
}

// Splits a class (or, with minDefs, a Python function holding that many functions) into its members.
// Returns false, adding nothing, when it has fewer than minDefs functions inside.
function addClass(lines, info, py, s, e, c, name, out, minDefs = 0) {
  const ci = out.length, units = [];
  const done = () => {
    if (units.filter((u) => u.kind === 'def').length < minDefs) return false;
    out.push(...units);
    return true;
  };
  let hdr = e - 1;
  for (let j = c; j < e; j++) if (py ? info[j].end === 0 : info[j].end >= 1) { hdr = j; break; }
  const cls = { kind: 'cls', name, s, e, h: c, hdr, parent: -1 };
  units.push(cls);
  let close = e;
  if (!py) {
    close = -1;
    for (let j = hdr + 1; j < e; j++) if (strip(lines[j])) close = j;
    if (close < 0 || info[close].depth < 1) return done();
  }
  const lo = hdr + 1;
  let st;
  if (py) {
    let ind = null;
    for (let j = lo; j < e; j++) if (strip(lines[j]) && info[j].depth === 0 && !info[j].open) { ind = indentOf(lines[j]); break; }
    if (ind === null || ind === 0) return done();
    st = starts(lines, info, lo, e, true, 0, ind);
  } else {
    st = starts(lines, info, lo, close, false, 1);
  }
  if (!st.length) return done();
  cls.e = st[0];
  for (const [ms, me, h] of statements(lines, st, close, py)) {
    const b = own(lines[h], py);
    const m = py ? PY_DEF.exec(b) : (JS_METHOD.exec(b) || JS_PROP_FN.exec(b));
    if (m && !KEYWORDS.has(m[1])) units.push({ kind: 'def', name: m[1], s: ms, e: me, h, parent: ci });
    else {
      const am = ASSIGN.exec(b);
      units.push({ kind: 'other', name: am ? am[1] : '', s: ms, e: me, h, parent: ci });
    }
  }
  if (!py) units.push({ kind: 'end', name: '', s: close, e, h: close, parent: ci });
  return done();
}

// ------------------------------------------------------------------ outlines

const collapse = (s) => s.replace(/[ \t]*\n[ \t]*/g, ' ').replace(/([(\[]) /g, '$1').replace(/,? ([)\]])/g, '$1');

function outline(u, lines, py) {
  const h = u.h, line = lines[h];
  const ind = line.slice(0, indentOf(line));
  if (u.kind === 'cls') return ind + collapse(strip(lines.slice(h, u.hdr + 1).join('\n')));
  if (u.kind === 'def') {
    const text = lines.slice(h, u.e).join('\n');
    const k = firstAtDepth0(text, py ? ':' : '{', py);
    if (k >= 0) return ind + rstrip(collapse(strip(text.slice(0, k)))) + (py ? ': ...' : ' { ... }');
  }
  const more = lines.slice(h + 1, u.e).some((x) => strip(x));
  return ind + strip(line) + (more ? ' ...' : '');
}

// ------------------------------------------------------------------ choosing what to keep

// words match names and bodies; names (plain task words) only match a whole name or a whole _/camel part of it.
// -> { text, kept, defs, words, sigs } or { fail: 'nothing' | 'too big' } or null (not Python/TS/JS).
export function focusFile(body, file, words, room, names = []) {
  const py = PY.test(file);
  if (!py && !TS.test(file)) return null;
  const lines = body.split('\n');
  const units = segment(lines, py);
  if (!units) return { fail: 'nothing' };
  const res = words.map((w) => [w, new RegExp('\\b' + w + '\\b', 'i')]);
  const lw = new Set(words.map((w) => w.toLowerCase()));
  const texts = units.map((u) => lines.slice(u.s, u.e).join('\n'));
  const tier = units.map(() => 0), score = units.map(() => 0), usedWords = [], named = new Set();
  units.forEach((u, k) => {
    if ((u.kind === 'def' || u.kind === 'cls') && lw.has(u.name.toLowerCase())) tier[k] = 1;
    else if (u.kind === 'def' || u.kind === 'cls' || u.kind === 'other') {
      const hits = res.filter(([, r]) => r.test(texts[k]));
      const parts = u.kind !== 'other' ? nameParts(u.name) : [];
      const nhits = names.filter((w) => parts.includes(w) || w === u.name.toLowerCase());
      for (const w of nhits) named.add(w);
      if (hits.length || nhits.length) { tier[k] = u.kind !== 'other' ? 2 : 4; score[k] = hits.length + nhits.length; }
    }
  });
  units.forEach((u, k) => {                                // a class named in the focus: all of it
    if (u.parent >= 0 && tier[u.parent] === 1 && units[u.parent].kind === 'cls') tier[k] = 1;
  });
  for (const [w, r] of res) if (units.some((_, k) => (tier[k] === 1 || tier[k] === 2) && r.test(texts[k]))) usedWords.push(w);
  usedWords.push(...names.filter((w) => named.has(w)));
  if (!tier.some((t) => t === 1 || t === 2)) return { fail: 'nothing' };
  const comment = py ? '#' : '//';
  const hb = Math.floor(room / 4);                         // the module header gets at most a quarter of the room
  let head = lines.slice(units[0].s, units[0].e);
  if (estimateTokens(head.join('\n')) > hb) {
    const cut = [];
    let size = 0;
    for (const x of head) {
      size += x.length + 1;
      if (Math.ceil(size / 4) > hb) break;
      cut.push(x);
    }
    head = [...cut, comment + ' … module header cut …'];
  }

  const render = (kept, sigs) => {
    const out = [...head];
    let run = [], ind = '';
    const flush = () => {
      const hidden = run.filter(([, h]) => h || !sigs).length;   // a one-line statement shown as it is hides nothing
      if (hidden) out.push(`${ind}${comment} … ${hidden} ${sigs ? 'outlined' : 'left out'} (not focused) …`);
      if (sigs) out.push(...run.map(([x]) => x));
      run = [];
    };
    for (let k = 1; k < units.length; k++) {
      const u = units[k];
      if (kept.has(k)) { flush(); out.push(...lines.slice(u.s, u.e)); }
      else if (u.kind === 'end') {
        if (sigs || kept.has(u.parent)) { flush(); out.push(...lines.slice(u.s, u.e)); }
      } else {
        if (!run.length) ind = lines[u.h].slice(0, indentOf(lines[u.h]));
        const o = outline(u, lines, py);
        run.push([o, strip(o) !== lines.slice(u.s, u.e).map(strip).filter(Boolean).join('\n')]);
      }
    }
    flush();
    return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n+$/, '');
  };

  const idx = units.map((_, k) => k);
  const order1 = idx.filter((k) => tier[k] === 1);
  const order2 = idx.filter((k) => tier[k] === 2).sort((a, b) => score[b] - score[a] || a - b);
  const order4 = idx.filter((k) => tier[k] === 4);
  const byName = new Map();
  units.forEach((u, k) => { if (u.kind === 'def') { if (!byName.has(u.name)) byName.set(u.name, []); byName.get(u.name).push(k); } });

  const choose = (sigs) => {
    let kept = new Set();
    const add = (k) => {
      if (kept.has(k)) return;
      const cand = new Set(kept).add(k);
      if (units[k].parent >= 0) cand.add(units[k].parent);
      if (estimateTokens(render(cand, sigs)) <= room) kept = cand;
    };
    for (const k of [...order1, ...order2]) add(k);
    const nFocus = [...kept].filter((k) => tier[k] === 1 || tier[k] === 2).length;
    const callees = [];
    for (const k of [...kept].sort((a, b) => a - b)) {
      if ((tier[k] === 1 || tier[k] === 2) && units[k].kind === 'def') {
        for (const [name, ks] of byName) {
          if (new RegExp('\\b' + name.replace(/\$/g, '\\$') + '[ \\t]*\\(').test(texts[k])) callees.push(...ks.filter((j) => j !== k && !kept.has(j)));
        }
      }
    }
    for (const k of [...[...new Set(callees)].sort((a, b) => a - b), ...order4]) add(k);
    return [kept, nFocus];
  };

  let sigs = true;
  let [kept, nf] = choose(true);
  if (estimateTokens(render(new Set(), true)) > room || nf < tier.filter((t) => t === 1 || t === 2).length) {
    const [k2, nf2] = choose(false);
    if (nf2 > nf) { sigs = false; kept = k2; nf = nf2; }
  }
  if (!nf) return { fail: 'too big' };
  const defs = idx.filter((k) => units[k].kind === 'def');
  return { text: render(kept, sigs), kept: defs.filter((k) => kept.has(k)).length, defs: defs.length, words: usedWords, sigs };
}
