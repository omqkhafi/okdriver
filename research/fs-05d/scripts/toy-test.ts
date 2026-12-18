// Toy test of the amended rule on hand-made numbers (nothing measured). It runs before any measured run and again at the end:
//   bun scripts/toy-test.ts          (exit code 1 on a failure; output kept in results/toy-test.txt)
import { evaluate, within, type Rules } from './verdict.ts';
import { deriveFloor, nullGaps, relGap } from './floors.ts';
import type { A3, Row } from './results.ts';

let fail = 0;
const check = (ok: boolean, what: string) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fail++; };
const rules = (floor: Partial<Rules['toleranceFloor']> = {}): Rules => ({
  fixedGrid: [16, 64, 128, 256], loadPoints: { closedForRule: 2048 },
  toleranceFloor: { thr: 0.05, p999: 0.2, sp99: 0.3, cpu: 0.05, ...floor }, wins: { margin: 0.1, baseline: { whenNoDefault: 'fixedDStar' } },
  validity: { minFastCompleted: 100000, clientBoundUtilisation: 0.92, proxyBoundUtilisation: 0.92 },
  simplicityOrder: ['control', 'fixed', 'latency-aware', 'rtt-aware', 'aimd'],
});
const C = 'loop|m0-fast|standalone|on';
const row = (k: string, p: string, m: Partial<Row>): Row => ({ l: 't', c: C, k, p, n: 5, dnf: 0, retries: 0, cpu: [10, 10, 10] as A3, util: 0.5, ov: 0, def: 0, fd: 103000, fo: 103000, ...m });
const closed = (k: string, thr: A3, cpu: A3, m: Partial<Row> = {}) => row(k, 'closed2048', { thr, cpu, ...m });
const open = (k: string, p999: A3, cpu: A3, m: Partial<Row> = {}) => row(k, 'open0.5', { p999, cpu, ...m });

// 1. the tolerance floor in `within`
{
  const R = rules(); const ref = closed('a', [98, 100, 102], [10, 10.2, 10.5]);
  const cpu = (x: number) => within(R, 'cpu', ref, closed('b', [100, 100, 100], [x, x, x]));
  check(cpu(10.4).ok && cpu(10.4).via === 'range', 'cpu 10.4 is inside the best run range (10.5): within noise via the range');
  check(cpu(10.6).ok && cpu(10.6).via === 'floor', 'cpu 10.6 is above the range but under median x 1.05 = 10.71: within noise via the floor');
  check(!cpu(10.8).ok, 'cpu 10.8 is above the floor: outside noise');
  const thr = (x: number) => within(R, 'thr', ref, closed('b', [x, x, x], [10, 10, 10]));
  check(thr(98.5).ok && thr(98.5).via === 'range', 'throughput 98.5 is inside the range (worst 98)');
  check(thr(96).ok && thr(96).via === 'floor', 'throughput 96 is below the range but above 100 / 1.05 = 95.2: within noise via the floor');
  check(!thr(94).ok, 'throughput 94 is outside noise');
  check(!within(R, 'cpu', ref, closed('b', [100, 100, 100], [null as unknown as number, null as unknown as number, null as unknown as number])).ok, 'a missing value is never within noise');
}
// 2. default, D*, and the same data under a zero floor (the FS-05 rule: no floor)
const unitSet = (): Row[] => [
  closed('control', [30, 31, 32], [10.2, 10.2, 10.2]), closed('fixed:16', [60, 61, 62], [10.2, 10.2, 10.2]), closed('fixed:128', [98, 100, 102], [10.6, 10.65, 10.7]), closed('rtt-aware', [98, 100, 102], [10, 10.2, 10.5]),
  closed('aimd', [80, 85, 90], [10.2, 10.2, 10.2]), closed('latency-aware', [61, 62, 63], [10.2, 10.2, 10.2]),
  open('control', [900, 1000, 1100], [20.2, 20.2, 20.2]), open('fixed:16', [800, 900, 1000], [20.2, 20.2, 20.2]), open('fixed:128', [16, 17, 19], [21, 21, 21]), open('rtt-aware', [14, 15, 17], [20, 20.2, 20.4]),
  open('aimd', [30, 40, 50], [20.2, 20.2, 20.2]), open('latency-aware', [800, 900, 1000], [20.2, 20.2, 20.2]),
];
{
  const e = evaluate(unitSet(), rules(), 'toy');
  check(e.validUnits === 2, 'two valid units');
  check(e.fixedD.dstar === 'fixed:128', `D* is fixed:128 (got ${e.fixedD.dstar})`);
  check(e.default === 'fixed:128', `with the floor, fixed:128 (cpu +4% to +4.4% above the best's worst run, p99.9 inside the best's range) is the default (got ${e.default})`);
  check(e.baseline === 'fixed:128', 'the baseline is the default');
  check(e.wins['rtt-aware'].count === 0, 'rtt-aware does not win: its worst p99.9 (17) is not better than the baseline best (16)');
  const z = evaluate(unitSet(), rules({ thr: 0, p999: 0, sp99: 0, cpu: 0 }), 'toy no floor');
  check(z.default !== 'fixed:128', `with floor 0 the +4% cpu of fixed:128 is outside the range, so fixed:128 is no default (got ${z.default})`);
}
// 3. wins: against ONE baseline (the default, else fixed:D*), worst run against best run, by a factor of 1 + max(margin, floor)
{
  const e0 = evaluate(unitSet(), rules(), 'toy default exists');
  check(e0.default === 'fixed:128' && Object.values(e0.wins).every((w: any) => w.count === 0), 'when the default is within noise of the best everywhere nobody can win against it (no vacuity: the baseline is one policy, and units differ)');
  // no default: fixed:128 is 20% behind rtt-aware on thr (unit 1) and 3.6x behind on p99.9 (unit 2); rtt-aware spends 50% more client CPU in unit 2
  const rows = unitSet().map((r) => (r.k === 'rtt-aware' && r.p === 'closed2048' ? { ...r, thr: [118, 120, 122] as A3 } : r.k === 'rtt-aware' && r.p === 'open0.5' ? { ...r, p999: [10, 11, 12] as A3, cpu: [30, 30, 30] as A3 } : r.k === 'fixed:128' && r.p === 'open0.5' ? { ...r, p999: [30, 40, 50] as A3 } : r));
  const e = evaluate(rows, rules(), 'toy wins');
  check(e.default === null && e.baseline === 'fixed:128', `no default, baseline is fixed:D* = fixed:128 (default ${e.default}, baseline ${e.baseline})`);
  check(e.wins['rtt-aware'].count === 2 && e.wins['rtt-aware'].units === 2, `rtt-aware wins thr (worst 118 >= 102 x 1.1 = 112.2) and p99.9 (worst 12 <= 30 / 1.2 = 25): ${JSON.stringify(e.wins['rtt-aware'].examples.map((x: any) => x.metric))}`);
  const e2 = evaluate(rows, rules({ thr: 0.2, p999: 3 }), 'toy wins, large floors');
  check(e2.wins['rtt-aware'].count === 0, 'with floors of 20% and 300% the same gaps (1.16 and 2.5) are not wins: need = max(margin, floor)');
  const e3 = evaluate(rows, rules({ thr: 0.02, p999: 0.02 }), 'toy wins, small floors');
  check(e3.wins['rtt-aware'].count === 2, 'with 2% floors the 10% margin decides');
  const e4 = evaluate(rows.map((r) => (r.k === 'rtt-aware' && r.p === 'closed2048' ? { ...r, thr: [105, 120, 122] as A3 } : r)), rules(), 'toy wins, wide range');
  check(e4.wins['rtt-aware'].examples.every((x: any) => x.metric !== 'thr'), 'a win needs the WORST run to beat the baseline best run: worst 105 < 112.2 is no win');
}
// 4. did not finish, correctness, and the best of a unit
{
  const rows = unitSet().map((r) => (r.k === 'rtt-aware' ? { ...r, dnf: 1, n: 3 } : r));
  const e = evaluate(rows, rules(), 'toy dnf');
  check(e.failsPerCandidate['rtt-aware'] === 2 && e.failingUnitsList['rtt-aware'][0].includes('did-not-finish'), 'a config that did not finish fails every unit it is in, as did-not-finish');
  const rows2 = unitSet().map((r) => (r.k === 'fixed:128' && r.p === 'closed2048' ? { ...r, def: 1 } : r));
  const e2 = evaluate(rows2, rules(), 'toy defect');
  check(e2.failingUnitsList['fixed:128'].some((s: string) => s.includes('correctness')), 'a delivery defect puts the config out of the unit, whatever its speed');
  const rows3 = unitSet().map((r) => (r.k === 'fixed:128' && r.p === 'closed2048' ? { ...r, thr: [500, 500, 500] as A3, def: 1 } : r));
  const e3 = evaluate(rows3, rules(), 'toy fast but wrong');
  check(e3.default !== null || e3.failsPerCandidate['rtt-aware'] === 0, 'a fast but incorrect row is not the best of its unit (rtt-aware is not pushed out of noise by it)');
}
// 5. validity: client-bound and indicative units stay out
{
  const rows = [...unitSet(), ...unitSet().map((r) => ({ ...r, c: 'd20|m0-fast|standalone|on', util: r.k === 'aimd' ? 0.95 : 0.5 }))];
  const e = evaluate(rows, rules(), 'toy validity');
  check(e.units === 4 && e.validUnits === 2 && e.excluded['client-bound'] === 2, 'a client-bound config puts the unit out');
  const rows2 = unitSet().map((r) => (r.p === 'open0.5' && r.k === 'control' ? { ...r, fo: 50000, fd: 50000 } : r));
  check(evaluate(rows2, rules(), 'toy short').validUnits === 0, 'a run with fewer than 100,000 fast statements makes the cell indicative');
}
// 6. no default: the baseline is fixed:D*
{
  const rows = unitSet().map((r) => (r.k === 'fixed:128' && r.p === 'closed2048' ? { ...r, thr: [70, 72, 74] as A3 } : r.k === 'rtt-aware' && r.p === 'open0.5' ? { ...r, p999: [60, 70, 80] as A3 } : r));
  const e = evaluate(rows, rules(), 'toy no default');
  check(e.default === null && e.baseline === e.fixedD.dstar, `no candidate within noise everywhere: default none, baseline is fixed:D* (${e.baseline})`);
}
// 7. deriving the floor from null gaps
{
  check(deriveFloor([0.01, 0.03, 0.02]) === 0.06, 'floor = 2 x largest ratio gap (3%) = 6%');
  check(deriveFloor([0.002]) === 0.02, 'floor never below 2%');
  check(deriveFloor([0.0251]) === 0.06, 'floor rounds up to a whole percent (5.02% -> 6%)');
  check(Math.abs(relGap(100, 110) - 0.1) < 1e-12 && Math.abs(relGap(110, 100) - 0.1) < 1e-12, 'ratio gap of two medians is max / min - 1, whichever is larger');
  const nr = (l: string, thr: A3): Row => ({ ...closed('rtt-aware', thr, [10, 10, 10]), l });
  const g = nullGaps([nr('null-a', [90, 100, 110]), nr('null-b', [92, 104, 112])]);
  check(g.length === 2 && g.some((x) => x.metric === 'thr' && Math.abs(x.gap - 4 / 100) < 1e-9), 'null gaps pair arm a with arm b per metric');
}
console.log(fail ? `${fail} FAILED` : 'toy test passed');
process.exit(fail ? 1 : 0);
