// Bundles just the files a task needs, without comments, blank runs or licence headers, under a token budget.
// Files that do not fit are listed as outlines (from the map) so the AI still knows they exist.
import { listFiles, readText, CODE } from './files.js';
import { estimateTokens } from './trim.js';
import { buildMap } from './map.js';
import { focusFile } from './focus.js';

const HASH = /\.(py|sh|ya?ml|rb)$/i;

export function slim(src, file) {
  let s = src.replace(/\r\n/g, '\n');
  if (HASH.test(file)) {
    s = s.replace(/^\s*#(?!!).*$/gm, '');                                         // whole-line # comments (keeps shebang)
  } else if (!/\.(json|md|html)$/i.test(file)) {
    s = s.replace(/^\s*\/\*[\s\S]*?\*\/\s*$/gm, '')                               // whole-line /* */ blocks
      .replace(/^\s*\/\/.*$/gm, '');                                              // whole-line // comments
  }
  if (/\.html$/i.test(file)) s = s.replace(/<!--[\s\S]*?-->/g, '');
  return s.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

// focus: identifiers from the task. A Python/TS/JS file over its share of the budget then keeps the functions
// that name or mention them whole, and the rest as one-line signatures (see focus.js). names: plain task words that
// only match function names (or a whole _/camel part of one).
export function pack(targets, { budget = 8000, root = process.cwd(), focus = [], names = [] } = {}) {
  const files = listFiles(targets.length ? targets : ['.'], root).filter((f) => CODE.test(f));
  const items = [];
  for (const f of files) {
    const src = readText(f, root);
    if (src == null) continue;
    const body = slim(src, f);
    items.push([f, src, body, estimateTokens(body) + 10]);
  }
  const parts = [], skipped = [];
  let used = 0, before = 0;
  for (let i = 0; i < items.length; i++) {
    const [f, src, body, t] = items[i];
    before += estimateTokens(src);
    if (used + t > budget) {
      const first = !parts.length && !skipped.length;
      let note = '';
      if (focus.length || names.length) {
        const avail = budget - used - 60;                         // what is left, less room for the === lines
        let room = Math.max(avail - items.slice(i + 1).reduce((a, x) => a + x[3], 0), Math.floor(avail / (items.length - i)));
        if (first) room = Math.max(200, room);
        const r = room >= 200 ? focusFile(body, f, focus, room, names) : null;
        if (r && r.text !== undefined) {
          const words = r.words.slice(0, 6).join(', ') + (r.words.length > 6 ? ` +${r.words.length - 6}` : '');
          const head = `focused on ${words}: ${r.kept} of ${r.defs} functions whole, the rest ${r.sigs ? 'as signatures' : 'left out'}; ~${t} tokens in full`;
          parts.push(`=== ${f} (${head}) ===\n${r.text}`);
          used += estimateTokens(r.text) + 10;
          continue;
        }
        if (r) note = r.fail === 'nothing' ? '; --focus matched nothing here' : '; the focused code alone is over the budget';
      }
      if (first) {                                                // the first file alone is too big: include its start
        const room = Math.max(200, budget - 60) * 4;
        parts.push(`=== ${f} (first ${Math.round(room / 4)} of ~${t} tokens; raise --budget for all of it${note}) ===\n${body.slice(0, room)}`);
        used = budget; continue;
      }
      skipped.push(f); continue;
    }
    parts.push(`=== ${f} ===\n${body}`); used += t;
  }
  let text = parts.join('\n\n');
  if (skipped.length) {
    const outline = buildMap(skipped, { maxTokens: Math.max(300, Math.floor(budget * 0.15)), root }).text;
    text += `\n\n=== not included (over the ${budget}-token budget); outline only ===\n${outline}`;
  }
  return { text, files: files.length, included: parts.length, before, after: estimateTokens(text) };
}
