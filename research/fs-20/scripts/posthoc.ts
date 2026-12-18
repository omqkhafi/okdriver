// POST HOC, after the recorded runs and after A2-N2 failed on PgBouncer with tracking on. Not part of rules.json and not used by verdict.ts.
// Control: the A2 workload (same text, different transform_null_equals via SET LOCAL) with every statement unnamed (scheme U), on every target.
// bun scripts/posthoc.ts <target>...   writes results/posthoc.jsonl
import { appendFileSync } from 'node:fs';
import { bringUp, bringUpDirect } from './poolers.ts';
import { prepareCell, runCell, type CellSpec } from './cell.ts';
import { RESULTS } from './lib/paths.ts';

for (const target of process.argv.slice(2)) {
  const h = target === 'direct' ? await bringUpDirect() : await bringUp(target);
  try {
    await prepareCell(h);
    const spec: CellSpec = { name: 'A2-U', mode: 'adv2', scheme: 'U', fallback: false, maxStmts: null, maxBytes: null, reps: 10, opsPerClient: 200, rt: false };
    const tot = { reps: 0, ops: 0, wrong: 0, errors: 0, firstStart: Date.now() };
    await runCell(h, spec, (r) => { tot.reps++; tot.ops += r.counts.ops ?? 0; const w = r.counts.wrong ?? {}; tot.wrong += (w.columns ?? 0) + (w.command ?? 0) + (w.rows ?? 0) + (w.values ?? 0); tot.errors += Object.values(r.counts.eOther ?? {}).reduce((a: number, b: any) => a + b, 0) + (r.counts.e26000 ?? 0) + (r.counts.e42P05 ?? 0); });
    appendFileSync(RESULTS + 'posthoc.jsonl', JSON.stringify({ kind: 'posthoc-A2-U', target, ...tot, end: Date.now() }) + '\n');
    console.log(target, JSON.stringify(tot));
  } finally { await h.down(); }
}
