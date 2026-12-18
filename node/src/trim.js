// Shrinks build/test logs before they go to a paid AI: keeps errors and their context, drops noise.
// Pure JavaScript, no model, no network.

const ERR = /(error|exception|traceback|failed|failure|panic|fatal|assert|cannot |is undefined|not found|ERR!|\bFAIL\b|expected .+ to )|\b(E\d{3,4}|TS\d{4}|NG\d{4})\b/i;
const NOISE_FRAME = /(node_modules|site-packages|dist-packages|<frozen |internal\/|node:internal)/;
const PROGRESS = /^\s*(\d{1,3}%|[#=>\-.\s]{10,}|\[[#=\s>-]+\])\s*$/;
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

export const estimateTokens = (s) => Math.ceil(s.length / 4);

export function trimLog(text, { context = 3, maxLines = 200 } = {}) {
  const lines = text.replace(ANSI, '').split(/\r?\n/);
  const out = [];
  const keep = new Set();
  lines.forEach((l, i) => {
    if (ERR.test(l)) for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) keep.add(j);
  });
  if (keep.size === 0) {                      // no errors: keep the head and the tail
    lines.slice(0, 20).forEach((_, i) => keep.add(i));
    lines.slice(-40).forEach((_, i) => keep.add(lines.length - 40 + i));
  }
  let last = -2, prev = null, repeat = 0, frames = 0;
  for (const i of [...keep].filter((i) => i >= 0).sort((a, b) => a - b)) {
    const l = lines[i].trimEnd();
    const gap = i > last + 1 && out.length; last = i;
    if (!l.trim() || PROGRESS.test(l)) continue;
    if (NOISE_FRAME.test(l)) { frames++; continue; }
    if (l === prev) { repeat++; continue; }
    if (repeat) { out.push(`  ... (same line ${repeat} more times)`); repeat = 0; }
    if (frames) { out.push(`  ... (${frames} library stack frames hidden)`); frames = 0; }
    if (gap) out.push('  ...');
    out.push(l); prev = l;
  }
  if (repeat) out.push(`  ... (same line ${repeat} more times)`);
  if (frames) out.push(`  ... (${frames} library stack frames hidden)`);
  const cut = out.length > maxLines ? [...out.slice(0, maxLines / 2), `  ... (${out.length - maxLines} lines hidden)`, ...out.slice(-maxLines / 2)] : out;
  let result = cut.join('\n');
  if (estimateTokens(result) >= estimateTokens(text)) result = text;   // never make it bigger
  return { text: result, before: estimateTokens(text), after: estimateTokens(result) };
}
