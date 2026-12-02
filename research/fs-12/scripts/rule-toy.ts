// The rule applied to invented numbers. Every clause of rules.json must flip an outcome. Exits 1 if any expectation fails.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, type CellData, type ImplData, type Rules, type RunData } from './rule.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'rules.json'), 'utf8')) as Rules;
// Only W1 is named for the rule; keep one cell so the toys stay readable.
const R: Rules = JSON.parse(JSON.stringify(rules));
R.workloads['W1']!.cells = ['W1-n1000-m4'];

type Spec = Record<string, number | { median: number; gap?: number; status?: string } | null>;
function impl(name: string, kind: string, v: number | { median: number; gap?: number; status?: string } | null): ImplData {
  if (v === null) return { name, kind, status: 'unavailable' };
  const o = typeof v === 'number' ? { median: v } : v;
  const gap = o.gap ?? 0.01;
  // series A sits at the median, series B at median * (1 + gap): the null gap is gap / (1 + gap / 2)
  return { name, kind, status: o.status ?? 'ok', A: Array.from({ length: 15 }, () => o.median), B: Array.from({ length: 15 }, () => o.median * (1 + gap)) };
}
function run(rt: string, s: Spec): RunData {
  const kinds: Record<string, string> = { 'js-ref': 'ref', 'js-lit': 'js', 'js-gen': 'js', wasm: 'accel', 'wasm-lit': 'accel', 'wasm-nocopy': 'report' };
  const cell: CellData = { workload: 'W1', impls: Object.entries(s).map(([n, v]) => impl(n, kinds[n]!, v)) };
  return { runtime: rt, cells: { 'W1-n1000-m4': cell } };
}
const RTS = R.ship_runtimes;
const all = (s: Spec | ((rt: string) => Spec)): Record<string, RunData> => Object.fromEntries(RTS.map((rt) => [rt, run(rt, typeof s === 'function' ? s(rt) : s)]));
// The baseline qualifies: best JS 100 ns per row, best accelerator 60 (gain 40%), null gaps 1%.
const base: Spec = { 'js-ref': 140, 'js-lit': 110, 'js-gen': 100, wasm: 70, 'wasm-lit': 60, 'wasm-nocopy': 40 };

interface T { name: string; clause: string; runs: Record<string, RunData>; expect: boolean; expectThroughput?: boolean }
const tests: T[] = [
  { name: 'baseline: 40% on all five', clause: '(control)', runs: all(base), expect: true },
  { name: 'gain 29% on all five', clause: 'threshold', runs: all({ ...base, 'wasm-lit': 71, wasm: 75 }), expect: false },
  { name: 'gain exactly 30% on all five', clause: 'threshold is >=', runs: all({ ...base, 'wasm-lit': 70, wasm: 75 }), expect: true },
  { name: '40% on four runtimes, 20% on workerd', clause: 'every runtime in ship_runtimes', runs: all((rt) => (rt === 'workerd' ? { ...base, 'wasm-lit': 80, wasm: 85 } : base)), expect: false },
  { name: '40% but null gap 25% (floor 50%)', clause: 'noise floor', runs: all({ ...base, 'wasm-lit': { median: 60, gap: 0.25 } }), expect: false },
  { name: '40%, null gap 4% (floor 8%): inside the floor of 5% would not matter, 8% is below 40%', clause: 'floor does not block a clear win', runs: all({ ...base, 'wasm-lit': { median: 60, gap: 0.04 } }), expect: true },
  { name: 'accelerator fails equality, would win by 40%', clause: 'equality gate', runs: all({ ...base, wasm: { median: 60, status: 'unequal' }, 'wasm-lit': { median: 60, status: 'unequal' } }), expect: false },
  { name: 'one runtime has no run file', clause: 'missing data is not a pass', runs: Object.fromEntries(Object.entries(all(base)).filter(([rt]) => rt !== 'bun')), expect: false },
  { name: 'js-gen unavailable everywhere; 25% against js-gen would fail, 45% against js-lit passes', clause: 'best JS is among the available ones', runs: all({ 'js-ref': 140, 'js-lit': 110, 'js-gen': null, wasm: 70, 'wasm-lit': 60, 'wasm-nocopy': 40 }), expect: true },
  { name: 'same numbers with js-gen at 80 ns: 25% only', clause: 'best JS is among the available ones (counterpart)', runs: all({ 'js-ref': 140, 'js-lit': 110, 'js-gen': 80, wasm: 70, 'wasm-lit': 60, 'wasm-nocopy': 40 }), expect: false },
  { name: 'only wasm-nocopy (report only) wins big', clause: 'reported_only candidates never count', runs: all({ ...base, wasm: 95, 'wasm-lit': 92, 'wasm-nocopy': 30 }), expect: false },
  { name: 'gain 25%: fails as time reduction, passes as throughput +33%', clause: 'sensitivity reading gates nothing', runs: all({ ...base, 'wasm-lit': 75, wasm: 80 }), expect: false, expectThroughput: true },
  { name: 'best accelerator is the generic one', clause: 'best of the accelerator candidates', runs: all({ ...base, wasm: 55, 'wasm-lit': 90 }), expect: true },
];

let bad = 0;
const lines: string[] = ['FS-12 rule on invented numbers (scripts/rule-toy.ts). The baseline qualifies; each other line flips one clause.', ''];
for (const t of tests) {
  const v = evaluate(R, t.runs).workloads['W1']!.cells[0]!;
  const ok = v.qualifies === t.expect && (t.expectThroughput === undefined || v.passesWithThroughputReading === t.expectThroughput);
  if (!ok) bad++;
  const first = v.runtimes.find((r) => !r.qualifies) ?? v.runtimes[0]!;
  lines.push(`${ok ? 'PASS' : 'FAIL'}  [${t.clause}] ${t.name}`);
  lines.push(`      qualifies=${v.qualifies} (expected ${t.expect}); throughput reading passes=${v.passesWithThroughputReading}; ${first.runtime}: gain ${first.gain === undefined ? 'n/a' : (first.gain * 100).toFixed(1) + '%'}, floor ${first.floor === undefined ? 'n/a' : (first.floor * 100).toFixed(1) + '%'}; ${first.reasons.join('; ') || 'no objection'}`);
}
// Every verdict value must be reachable: both qualifies=true and qualifies=false occur above, and each clause appears with a flip.
lines.push('', bad ? `${bad} toy expectation(s) FAILED` : `all ${tests.length} toy expectations held`);
console.log(lines.join('\n'));
process.exit(bad ? 1 : 0);
