import fs from 'node:fs';
import { STATS, HOME, ensure } from './paths.js';

// Local only: a line per action in ~/.tokenlite/stats.jsonl. Never sent anywhere.
export function record(kind, before, after) {
  ensure(HOME);
  fs.appendFileSync(STATS, JSON.stringify({ t: new Date().toISOString(), kind, before, after }) + '\n', { mode: 0o600 });
}

export function summary(days = 7) {
  if (!fs.existsSync(STATS)) return { count: 0, saved: 0, local: 0 };
  const since = Date.now() - days * 864e5;
  let count = 0, saved = 0, local = 0;
  for (const l of fs.readFileSync(STATS, 'utf8').split('\n')) {
    if (!l) continue;
    try {
      const r = JSON.parse(l);
      if (Date.parse(r.t) < since) continue;
      count++;
      if (r.kind === 'local') local += r.before; else saved += Math.max(0, r.before - r.after);
    } catch { /* skip a broken line */ }
  }
  return { count, saved, local };
}
