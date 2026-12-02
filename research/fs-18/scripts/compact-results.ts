// Keeps the committed result files under the folder's size limit. Counts, verdict inputs and every number any report script reads are
// untouched; only the illustrative samples are cut: two per cell and probe set (instead of up to six), without the reference
// signature, at most three events each, and the statement hex cut to 240 characters. Idempotent. Usage: bun scripts/compact-results.ts
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.ts';

const slim = (s: any) => { const o = { ...s }; delete o.ref; if (Array.isArray(o.events)) o.events = o.events.slice(0, 3); if (typeof o.sql === 'string' && o.sql.length > 240) { o.sql = o.sql.slice(0, 240); o.sqlTruncated = true; } if (typeof o.why === 'string') o.why = o.why.slice(0, 200); return o; };
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.json') ? [p] : []; });
let before = 0, after = 0;
for (const f of ['fuzz', 'plants', 'observations', 'mutation'].flatMap((d) => walk(join(ROOT, 'results', d)))) {
  const raw = readFileSync(f, 'utf8'); before += raw.length;
  const j = JSON.parse(raw);
  for (const v of Object.values<any>(j.strategies ?? {})) for (const c of v.cells) c.samples = (c.samples as any[]).slice(0, 2).map(slim);
  for (const byS of Object.values<any>(j.probes ?? {})) for (const p of Object.values<any>(byS)) p.samples = (p.samples as any[]).slice(0, 2).map(slim);
  for (const t of Object.values<any>(j.trackers ?? {})) if (t.firstDivergence) t.firstDivergence = t.firstDivergence.slice(0, 4);
  j.samplesCompactedBy = 'scripts/compact-results.ts';
  const out = JSON.stringify(j, null, 2) + '\n'; after += out.length;
  writeFileSync(f, out);
}
console.log(`result files: ${(before / 1024).toFixed(0)} KiB -> ${(after / 1024).toFixed(0)} KiB`);
