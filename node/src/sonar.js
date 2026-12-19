// Short SonarQube / SonarCloud issue list for an AI: open issues grouped by rule, worst first, with file:line places.
// Input: the JSON of the Sonar web API  api/issues/search  (you fetch it with your own token; tokenlite does no
// network access). Several pages can be concatenated or given as several files.
import { estimateTokens } from './trim.js';

const RANK = { BLOCKER: 0, CRITICAL: 1, HIGH: 1, MAJOR: 2, MEDIUM: 2, MINOR: 3, LOW: 3, INFO: 4 };
const CLOSED = new Set(['CLOSED', 'RESOLVED']);

function parseAll(raw) {
  const docs = [];
  let depth = 0, start = -1, str = false, esc = false;        // top-level JSON objects, one after another (pages)
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (str) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === '{') { if (depth++ === 0) start = i; }
    else if (c === '}' && depth > 0 && --depth === 0) {
      try { docs.push(JSON.parse(raw.slice(start, i + 1))); } catch { /* not JSON */ }
    }
  }
  if (!docs.some((d) => Array.isArray(d.issues))) throw new Error('Not Sonar JSON. Save the output of  api/issues/search  and run:  tokenlite sonar issues.json');
  return docs.flatMap((d) => d.issues || []);
}

const sevOf = (i) => {
  const imp = (i.impacts || []).map((x) => x.severity).sort((a, b) => (RANK[a] ?? 9) - (RANK[b] ?? 9))[0];
  return (i.severity || imp || 'INFO').toUpperCase();
};

export function compactSonar(raw, { maxRules = 30, maxPlaces = 6, min = null } = {}) {
  let issues = parseAll(raw).filter((i) => !CLOSED.has(i.status) && !i.resolution);
  if (min) issues = issues.filter((i) => (RANK[sevOf(i)] ?? 9) <= (RANK[min.toUpperCase()] ?? 9));
  if (!issues.length) {
    const text = 'Sonar: no open issues' + (min ? ` at ${min.toUpperCase()} or worse.` : '.');
    return { text, before: estimateTokens(raw), after: estimateTokens(text), issues: 0 };
  }
  const rules = new Map();
  const files = new Set();
  const count = {};
  for (const i of issues) {
    const sev = sevOf(i);
    count[sev] = (count[sev] || 0) + 1;
    const file = String(i.component || '').replace(/^[^:]*:/, '');
    files.add(file);
    const r = rules.get(i.rule) || { rule: i.rule, sev, type: i.type || '', msg: i.message || '', places: [] };
    if ((RANK[sev] ?? 9) < (RANK[r.sev] ?? 9)) r.sev = sev;
    if (i.message && (!r.msg || i.message.length < r.msg.length)) r.msg = i.message;   // the shortest message is usually the generic one
    r.places.push(i.line ? `${file}:${i.line}` : file);
    rules.set(i.rule, r);
  }
  const sorted = [...rules.values()].sort((a, b) => (RANK[a.sev] ?? 9) - (RANK[b.sev] ?? 9) || b.places.length - a.places.length);
  const counts = Object.keys(count).sort((a, b) => (RANK[a] ?? 9) - (RANK[b] ?? 9)).map((k) => `${count[k]} ${k}`).join(', ');
  const out = [`Sonar: ${issues.length} open issue${issues.length === 1 ? '' : 's'} (${counts}) in ${files.size} file${files.size === 1 ? '' : 's'}, ${rules.size} rule${rules.size === 1 ? '' : 's'}`,
    'Fix with the smallest change that keeps behaviour the same; run the unit tests, e2e tests and build after each rule.', ''];
  for (const r of sorted.slice(0, maxRules)) {
    out.push(`${r.sev.padEnd(8)} ${r.rule}${r.type ? ` ${r.type}` : ''} (${r.places.length}×): ${r.msg.slice(0, 160)}`);
    out.push('  ' + r.places.slice(0, maxPlaces).join(', ') + (r.places.length > maxPlaces ? `, +${r.places.length - maxPlaces} more` : ''));
  }
  if (sorted.length > maxRules) out.push('', `... ${sorted.length - maxRules} more rules. Show only the worst:  --min=critical`);
  const text = out.join('\n');
  return { text, before: estimateTokens(raw), after: estimateTokens(text), issues: issues.length };
}
