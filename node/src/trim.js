// Shrinks build/test logs before they go to a paid AI: keeps errors and their context, drops noise,
// and groups the same error repeated across many files. Pure JavaScript, no model, no network.

const ERR = /(error|exception|traceback|failed|failure|panic|fatal|assert|cannot |is undefined|not found|ERR!|\bFAIL\b|expected .+ to |^\s*[✕✖×●]\s|^\s*(Expected|Received):)|\b(E\d{3,4}|TS\d{4}|NG\d{4})\b/i;
const SUMMARY = /^\s*(Tests?:|Test Suites:|Snapshots:|Executed \d+ of \d+|TOTAL:|=+ .*\b(passed|failed|error)s?\b.* =+$|Ran \d+ tests? in|FAILED \(|OK( \(|$)|\d+ (passing|failing|pending)\b|Found \d+ errors?|✖ \d+ problems?|Build at:|Error: Process completed with exit code)/i;
const NOISE_FRAME = /(node_modules|site-packages|dist-packages|<frozen |internal\/|node:internal)/;
const PROGRESS = /^\s*(\d{1,3}%|[#=>\-.\s]{10,}|\[[#=\s>-]+\])\s*$|\.\.\.\s*\d{1,3}%\s*$|^\s*[-|\\\/]\s+(Generating|Building|Compiling|Bundling)\b/i;
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const LOC = /(?:[A-Za-z]:)?[\w@./\\-]+\.(?:tsx?|jsx?|mjs|cjs|py|html|s?css|json|vue)(?:[:(]\d+(?:[:,]\d+)?\)?)?/g;
const CODE_ID = /\b(TS\d{4}|NG\d{4,5}|E\d{3,4}|[A-Z]\d{3,4})\b/;
const KEEP_EACH = 2;                                           // full copies kept of each repeated error

export const estimateTokens = (s) => Math.ceil(s.length / 4);

// The same error in different files has the same signature: locations and numbers removed.
const signature = (l) => l.replace(LOC, '<file>').replace(/\b\d+\b/g, '#').replace(/\s+/g, ' ').trim();

export function trimLog(text, { context = 3, maxLines = 200 } = {}) {
  const lines = text.replace(ANSI, '').split(/\r?\n/);
  const keep = new Set();
  const groups = new Map();                                    // signature -> { line, count, files }
  const occ = [];                                              // per line: which copy of its error this is
  lines.forEach((l, i) => {
    if (SUMMARY.test(l) || !ERR.test(l)) return;
    const sig = signature(l);
    const g = groups.get(sig) || { line: l.trim(), count: 0, files: new Set() };
    occ[i] = g.count++;
    for (const f of l.match(LOC) || []) g.files.add(f.replace(/[:(].*$/, ''));
    groups.set(sig, g);
  });
  const hidden = (i) => occ[i] !== undefined && occ[i] >= KEEP_EACH;   // a repeat beyond the copies we show
  lines.forEach((l, i) => {
    if (SUMMARY.test(l)) { keep.add(i); return; }
    if (occ[i] === undefined || hidden(i)) return;
    for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) if (!hidden(j)) keep.add(j);
  });
  if (keep.size === 0) {                                       // no errors: keep the head and the tail
    lines.slice(0, 20).forEach((_, i) => keep.add(i));
    lines.slice(-40).forEach((_, i, tail) => keep.add(lines.length - tail.length + i));
  }
  const out = [];
  const repeated = [...groups.values()].filter((g) => g.count > KEEP_EACH).sort((a, b) => b.count - a.count);
  if (repeated.length) {
    out.push('Repeated errors (first ' + KEEP_EACH + ' of each shown below):');
    for (const g of repeated.slice(0, 15)) {
      const id = CODE_ID.exec(g.line)?.[1];
      let msg = g.line.replace(LOC, ''), prevMsg;
      do { prevMsg = msg; msg = msg.replace(/^[\s:\-–]*(error|warning)?(\s+in)?[\s:\-–]*/i, ''); } while (msg !== prevMsg);
      msg = msg.trim().slice(0, 140);
      out.push(`  ${g.count}× ${id && !msg.includes(id) ? id + ' ' : ''}${msg}${g.files.size > 1 ? `  (${g.files.size} files)` : ''}`);
    }
    out.push('');
  }
  let last = -2, prev = null, repeat = 0, frames = 0, body = 0;
  for (const i of [...keep].filter((i) => i >= 0).sort((a, b) => a - b)) {
    const l = lines[i].trimEnd();
    const gap = i > last + 1 && body; last = i;
    if (!l.trim() || PROGRESS.test(l)) continue;
    if (NOISE_FRAME.test(l)) { frames++; continue; }
    if (l === prev) { repeat++; continue; }
    if (repeat) { out.push(`  ... (same line ${repeat} more times)`); repeat = 0; }
    if (frames) { out.push(`  ... (${frames} library stack frames hidden)`); frames = 0; }
    if (gap) out.push('  ...');
    out.push(l); prev = l; body++;
  }
  if (repeat) out.push(`  ... (same line ${repeat} more times)`);
  if (frames) out.push(`  ... (${frames} library stack frames hidden)`);
  const cut = out.length > maxLines ? [...out.slice(0, maxLines / 2), `  ... (${out.length - maxLines} lines hidden)`, ...out.slice(-maxLines / 2)] : out;
  let result = cut.join('\n');
  if (estimateTokens(result) >= estimateTokens(text)) result = text;   // never make it bigger
  return { text: result, before: estimateTokens(text), after: estimateTokens(result) };
}
