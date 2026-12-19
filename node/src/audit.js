// Short `npm audit --json` report for an AI: one line per vulnerable package, split into safe fixes (no breaking
// change), fixes that need a major upgrade (may break the app: test before and after) and no fix yet.
// Reads the JSON that npm itself printed; tokenlite does no network access.
import { estimateTokens } from './trim.js';

const RANK = { critical: 0, high: 1, moderate: 2, low: 3, info: 4 };

export function compactAudit(raw) {
  let j;
  try { j = JSON.parse(raw); } catch { throw new Error('Not JSON. Use:  npm audit --json | tokenlite audit'); }
  const vulns = j.vulnerabilities;
  if (!vulns || typeof vulns !== 'object') {
    if (j.error) throw new Error('npm audit failed: ' + (j.error.summary || j.error.code || 'unknown error'));
    throw new Error('No "vulnerabilities" in this JSON. Use npm 7 or newer:  npm audit --json | tokenlite audit');
  }
  const groups = { safe: [], major: [], none: [] };
  for (const v of Object.values(vulns)) {
    const adv = (v.via || []).filter((x) => typeof x === 'object');
    const through = (v.via || []).filter((x) => typeof x === 'string');
    const titles = [...new Set(adv.map((a) => String(a.title || '').replace(new RegExp(`^${v.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(has|is|vulnerable to|:)?\\s*`, 'i'), '')))];
    const what = adv.length
      ? titles[0].slice(0, 90) + (titles.length > 1 ? ` (+${titles.length - 1} more)` : '')
      : `through ${through.slice(0, 3).join(', ')}`;
    const where = v.isDirect ? 'direct' : 'indirect';
    const f = v.fixAvailable;
    const line = { sev: v.severity, text: `${v.severity.padEnd(8)} ${v.name} ${v.range || ''}  ${what}  [${where}]` };
    if (f === true || (f && !f.isSemVerMajor)) groups.safe.push(line);
    else if (f && f.isSemVerMajor) groups.major.push({ ...line, fix: `${f.name}@${f.version}`, name: v.name });
    else groups.none.push(line);
  }
  const m = j.metadata?.vulnerabilities || {};
  const counts = Object.keys(RANK).filter((k) => m[k]).map((k) => `${m[k]} ${k}`).join(', ');
  const total = m.total ?? Object.keys(vulns).length;
  const out = [`npm audit: ${total} vulnerable package${total === 1 ? '' : 's'}${counts ? ` (${counts})` : ''}`];
  const sect = (title, rows) => {
    if (!rows.length) return;
    rows.sort((a, b) => (RANK[a.sev] ?? 9) - (RANK[b.sev] ?? 9) || a.text.localeCompare(b.text));
    out.push('', title, ...rows.map((r) => '  ' + r.text));
  };
  sect('Safe to fix, no breaking change:  npm audit fix  (then run the unit tests, e2e tests and build)', groups.safe);
  if (groups.major.length) {
    const by = new Map();
    for (const r of groups.major) { const g = by.get(r.fix) || []; g.push(r); by.set(r.fix, g); }
    out.push('', 'Needs a MAJOR upgrade, may break the UI or services. One at a time: read its migration guide, then run the unit tests, e2e tests and build. Never npm audit fix --force');
    for (const [fix, rows] of [...by].sort((a, b) => Math.min(...a[1].map((r) => RANK[r.sev] ?? 9)) - Math.min(...b[1].map((r) => RANK[r.sev] ?? 9)) || b[1].length - a[1].length)) {
      rows.sort((a, b) => (RANK[a.sev] ?? 9) - (RANK[b.sev] ?? 9));
      const worst = rows.filter((r) => (RANK[r.sev] ?? 9) <= 1);
      out.push(`  upgrade ${fix} fixes ${rows.length} package${rows.length === 1 ? '' : 's'}` + (worst.length ? `, incl. ${worst.slice(0, 4).map((r) => `${r.sev} ${r.name}`).join(', ')}${worst.length > 4 ? ` +${worst.length - 4}` : ''}` : ''));
    }
  }
  sect('No fix released yet: check for a newer parent package, an "overrides" entry, or a replacement', groups.none);
  if (!total) out.push('', 'Nothing to fix.');
  const text = out.join('\n');
  return { text, before: estimateTokens(raw), after: estimateTokens(text), safe: groups.safe.length, major: groups.major.length, none: groups.none.length };
}
