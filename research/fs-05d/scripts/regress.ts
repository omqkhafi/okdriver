// Regression test of the copied rule (rules-fs05c.json: FS-05c's rules.json byte for byte, FS-05c's floors): scripts/verdict.ts, run on FS-05c's own s2 rows (results/fs05c-s2-runs.jsonl, extracted from research/fs-05c/results/runs.jsonl at the base
// commit, label s2), must give FS-05c's published verdict E1 (D* fixed:256 in 9 of 15 units, no default, units outside noise control 14, fixed:256 6, latency-aware 11, rtt-aware 4, rtt-aware:256 3,
// rtt-aware:512 3, aimd 13). Exit code 1 on a difference. bun scripts/regress.ts
import { readFileSync } from 'node:fs';
import { aggregateRuns, fromArray } from './results.ts';
import { evaluate, outcome, poolerLine, type Rules } from './verdict.ts';

const ROOT = new URL('../', import.meta.url).pathname;
const rules = JSON.parse(readFileSync(ROOT + 'rules-fs05c.json', 'utf8')) as Rules;
(rules as any).simplicityOrder = JSON.parse(readFileSync(ROOT + 'results/simplest.json', 'utf8')).order.map((r: { policy: string }) => r.policy);
const rows = aggregateRuns(readFileSync(ROOT + 'results/fs05c-s2-runs.jsonl', 'utf8').split('\n').slice(1).filter(Boolean).map((l) => fromArray(JSON.parse(l))));
const e = evaluate(rows, rules, 'FS-05c s2');
let fail = 0;
const check = (ok: boolean, what: string) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fail++; };
check(e.validUnits === 15, `15 valid units (got ${e.validUnits})`);
check(e.fixedD.dstar === 'fixed:256' && e.fixedD.score[0].within === 9, `D* fixed:256 within noise in 9 units (got ${e.fixedD.dstar}, ${e.fixedD.score[0].within})`);
check(e.default === null, 'no default');
const want: Record<string, number> = { control: 14, 'fixed:256': 6, 'latency-aware': 11, 'rtt-aware': 4, 'rtt-aware:256': 3, 'rtt-aware:512': 3, aimd: 13 };
for (const [k, n] of Object.entries(want)) check(e.failsPerCandidate[k] === n, `${k} outside noise in ${n} units (got ${e.failsPerCandidate[k]})`);
check(e.fixedVsRttAware['fixed:256'].withinNoiseOfRttAware === 12, `fixed:256 within noise of rtt-aware in 12 (got ${e.fixedVsRttAware['fixed:256'].withinNoiseOfRttAware})`);
// The outcomes of protocol.json (a, b, c) on FS-05c's rows, relabelled as variants: a copy of rtt-aware is outside noise in a gap unit (c), a copy of fixed:256 is inside both gap units
// and outside noise elsewhere (b), and a made-up row that takes the best median of every metric in every unit is within noise everywhere (a).
{
  const protocol = { outcomes: { gapUnits: ['d20|m0-fast|standalone|on#closed2048', 'd20|m0-fast|standalone|on#open0.8'] } };
  const clone = (from: string, as: string) => rows.filter((r) => r.k === from).map((r) => ({ ...r, k: as }));
  const perfect = (as: string) => {
    const out: typeof rows = [];
    for (const p of new Set(rows.map((r) => `${r.c}#${r.p}`))) {
      const g = rows.filter((r) => `${r.c}#${r.p}` === p && !r.k.startsWith('control')); const base = { ...g[0]!, k: as };
      for (const m of ['thr', 'p999', 'sp99', 'cpu'] as const) if (base[m]) { const meds = g.map((r) => r[m]![1]); const b = m === 'thr' ? Math.max(...meds) : Math.min(...meds); base[m] = [b, b, b]; }
      out.push(base);
    }
    return out;
  };
  const e2 = evaluate([...rows, ...clone('rtt-aware', 'rtt-aware:256'), ...clone('fixed:256', 'rtt-aware:512'), ...perfect('rtt-aware:1024')], rules, 'toy', protocol);
  check(e2.outcomes['rtt-aware:256'].outcome === 'c', `a copy of rtt-aware is outcome c (got ${e2.outcomes['rtt-aware:256'].outcome})`);
  check(e2.outcomes['rtt-aware:512'].outcome === 'c', `a copy of fixed:256 is outcome c on FS-05c's rows: it is outside noise in the 19.64 ms closed-loop unit on cpu (got ${e2.outcomes['rtt-aware:512'].outcome})`);
  check(e2.outcomes['rtt-aware:1024'].outcome === 'a', `the best-of-everything row is outcome a (got ${e2.outcomes['rtt-aware:1024'].outcome})`);
  check(e2.chosenVariant === 'rtt-aware:1024' && e2.overallOutcome === 'rtt-aware:1024', `chosen and overall variant (got ${e2.chosenVariant}, ${e2.overallOutcome})`);
}
// FS-05d's outcome(): a (no direct miss, pooler line passed), b (only misses the reference also has), c (a new direct miss or a pooler-line miss or a failed pooler check)
{
  const f = (unit: string, bad: string[]) => ({ unit, gaps: Object.fromEntries(bad.map((m) => [m, 0.5])), bad });
  const mk = (x: any[], r: any[]) => ({ validUnits: 15, failsDetail: { X: x, R: r } });
  const rowP = (k: string, c: string, p: string, v: number) => ({ l: 's3', c, k, p, n: 5, dnf: 0, retries: 0, cpu: [1, 1, 1], util: 0.5, ov: 0, def: 0, fd: 1, fo: 1, p999: [v, v, v] }) as any;
  const run = (k: string, c: string, p: string, v: number) => ({ l: 's3', c, k, p, r: 0, p999: v }) as any;
  const mkLine = (xv: number) => { const rowsP = ['loop', 'loopT', 'd20'].flatMap((c) => ['open0.5', 'open0.8'].flatMap((p) => [rowP('X', c, p, xv), rowP('R', c, p, 900)])); return poolerLine(rowsP, rowsP.map((r) => run(r.k, r.c, r.p, r.p999[1])), 400); };
  const ok = mkLine(100), bad = mkLine(100); bad.X!.units[0]!.miss = true; bad.X!.misses = 1;
  check(outcome(mk([], [f('u1', ['thr'])]), ok, 'X', 'R', true).outcome === 'a', 'toy: no miss, pooler line passed -> a');
  check(outcome(mk([f('u1', ['thr'])], [f('u1', ['thr']), f('u2', ['cpu'])]), ok, 'X', 'R', true).outcome === 'b', 'toy: only a miss the reference also has -> b');
  check(outcome(mk([f('u1', ['thr', 'cpu'])], [f('u1', ['thr'])]), ok, 'X', 'R', true).outcome === 'c', 'toy: a new metric miss in a unit the reference also misses -> c');
  check(outcome(mk([], []), bad, 'X', 'R', true).outcome === 'c', 'toy: pooler-line miss -> c');
  check(outcome(mk([], []), ok, 'X', 'R', false).outcome === 'c', 'toy: failed pooler check -> c');
  check(ok.R!.misses === 6 && ok.X!.misses === 0, `toy: pooler line counts 6 misses for a config at 900 ms and 0 at 100 ms (got ${ok.R!.misses}, ${ok.X!.misses})`);
}
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(fail ? 1 : 0);
