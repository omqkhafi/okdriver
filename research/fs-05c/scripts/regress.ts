// Regression test of the copied rule (rules-fs05b.json, FS-05b's floors): scripts/verdict.ts, run on FS-05b's own s2 rows (results/fs05b-s2-runs.jsonl, extracted from research/fs-05b/results/runs.jsonl at the base
// commit), must give FS-05b's published verdict (D* fixed:256, no default, units outside noise control 13, fixed:256 5, latency-aware 13, rtt-aware 3, aimd 13; fixed:256 within
// noise of rtt-aware in 11 units). Exit code 1 on a difference. bun scripts/regress.ts
import { readFileSync } from 'node:fs';
import { aggregateRuns, fromArray } from './results.ts';
import { evaluate, type Rules } from './verdict.ts';

const ROOT = new URL('../', import.meta.url).pathname;
const rules = JSON.parse(readFileSync(ROOT + 'rules-fs05b.json', 'utf8')) as Rules; // FS-05b's own rule, byte for byte: the floors measured on FS-05b's machine
(rules as any).simplicityOrder = JSON.parse(readFileSync(ROOT + 'results/simplest.json', 'utf8')).order.map((r: { policy: string }) => r.policy);
const rows = aggregateRuns(readFileSync(ROOT + 'results/fs05b-s2-runs.jsonl', 'utf8').split('\n').slice(1).filter(Boolean).map((l) => fromArray(JSON.parse(l))));
const e = evaluate(rows, rules, 'FS-05b s2');
let fail = 0;
const check = (ok: boolean, what: string) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fail++; };
check(e.validUnits === 15, `15 valid units (got ${e.validUnits})`);
check(e.fixedD.dstar === 'fixed:256', `D* fixed:256 (got ${e.fixedD.dstar})`);
check(e.default === null, 'no default');
const want: Record<string, number> = { control: 13, 'fixed:256': 5, 'latency-aware': 13, 'rtt-aware': 3, aimd: 13 };
for (const [k, n] of Object.entries(want)) check(e.failsPerCandidate[k] === n, `${k} outside noise in ${n} units (got ${e.failsPerCandidate[k]})`);
check(e.fixedVsRttAware['fixed:256'].withinNoiseOfRttAware === 11, `fixed:256 within noise of rtt-aware in 11 (got ${e.fixedVsRttAware['fixed:256'].withinNoiseOfRttAware})`);
check(e.fixedVsRttAware['fixed:128'].withinNoiseOfRttAware === 9, `fixed:128 within noise of rtt-aware in 9 (got ${e.fixedVsRttAware['fixed:128'].withinNoiseOfRttAware})`);
check(e.fixedVsRttAware['fixed:64'].withinNoiseOfRttAware === 6 && e.fixedVsRttAware['fixed:16'].withinNoiseOfRttAware === 4, 'fixed:64 in 6 and fixed:16 in 4');
// The outcomes of protocol.json (a, b, c) on FS-05b's rows, relabelled as variants: a copy of rtt-aware is outside noise in a gap unit (c), a copy of fixed:256 is inside both gap units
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
  check(e2.outcomes['rtt-aware:512'].outcome === 'b', `a copy of fixed:256 is outcome b (got ${e2.outcomes['rtt-aware:512'].outcome})`);
  check(e2.outcomes['rtt-aware:1024'].outcome === 'a', `the best-of-everything row is outcome a (got ${e2.outcomes['rtt-aware:1024'].outcome})`);
  check(e2.chosenVariant === 'rtt-aware:1024' && e2.overallOutcome === 'rtt-aware:1024', `chosen and overall variant (got ${e2.chosenVariant}, ${e2.overallOutcome})`);
}
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(fail ? 1 : 0);
