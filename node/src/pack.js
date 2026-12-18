// Bundles just the files a task needs, without comments, blank runs or licence headers, under a token budget.
// Files that do not fit are listed as outlines (from the map) so the AI still knows they exist.
import { listFiles, readText, CODE } from './files.js';
import { estimateTokens } from './trim.js';
import { buildMap } from './map.js';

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

export function pack(targets, { budget = 8000, root = process.cwd() } = {}) {
  const files = listFiles(targets.length ? targets : ['.'], root).filter((f) => CODE.test(f));
  const parts = [], skipped = [];
  let used = 0, before = 0;
  for (const f of files) {
    const src = readText(f, root);
    if (src == null) continue;
    before += estimateTokens(src);
    const body = slim(src, f);
    const t = estimateTokens(body) + 10;
    if (used + t > budget) {
      if (!parts.length && !skipped.length) {                     // the first file alone is too big: include its start
        const room = Math.max(200, budget - 60) * 4;
        parts.push(`=== ${f} (first ${Math.round(room / 4)} of ~${t} tokens; raise --budget for all of it) ===\n${body.slice(0, room)}`);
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
