// Step 1: the null comparison. The same policy twice (arms null-a and null-b, five runs each, interleaved) on the real harness measures
// how far two medians of identical configurations differ by chance, per metric. The tolerance floor of a metric is
//     max(minFloor, 2 x the largest ratio gap of two medians seen in any null unit), rounded up to a whole percent,
// where the ratio gap of two medians is max / min - 1. A floor f then reads: a median up to (1 + f) times worse than the reference is within noise.
// bun scripts/floors.ts  ->  results/null-floors.json   (reads results/runs.jsonl)
import { readFileSync, writeFileSync } from 'node:fs';
import { aggregateRuns, fromArray, type Row } from './results.ts';

export const MIN_FLOOR = 0.02, FACTOR = 2;
export type M = 'thr' | 'p999' | 'sp99' | 'cpu';
export const roundUpPercent = (x: number) => Math.ceil(x * 100 - 1e-9) / 100;
/** ratio gap of two medians: how many times the larger exceeds the smaller, minus 1 */
export const relGap = (a: number, b: number) => Math.max(a, b) / Math.min(a, b) - 1;
export function deriveFloor(gaps: number[]): number { return Math.max(MIN_FLOOR, roundUpPercent(FACTOR * Math.max(0, ...gaps))); }
export function nullGaps(rows: Row[]) {
  const a = new Map(rows.filter((r) => r.l === 'null-a').map((r) => [`${r.c}#${r.k}#${r.p}`, r]));
  const out: { unit: string; metric: M; medA: number; medB: number; gap: number; rangeA: number; rangeB: number }[] = [];
  for (const rb of rows.filter((r) => r.l === 'null-b')) {
    const ra = a.get(`${rb.c}#${rb.k}#${rb.p}`); if (!ra) continue;
    for (const m of ['thr', 'p999', 'sp99', 'cpu'] as M[]) {
      const x = ra[m], y = rb[m]; if (!x || !y || x[1] === null || y[1] === null) continue;
      out.push({ unit: `${rb.c}#${rb.k}#${rb.p}`, metric: m, medA: x[1], medB: y[1], gap: relGap(x[1], y[1]), rangeA: (x[2] - x[0]) / x[1], rangeB: (y[2] - y[0]) / y[1] });
    }
  }
  return out;
}
if (import.meta.main) {
  const ROOT = new URL('../', import.meta.url).pathname;
  const runs = readFileSync(ROOT + 'results/runs.jsonl', 'utf8').split('\n').slice(1).filter(Boolean).map((l) => fromArray(JSON.parse(l)));
  const gaps = nullGaps(aggregateRuns(runs));
  const floors: Record<string, any> = {};
  for (const m of ['thr', 'p999', 'sp99', 'cpu'] as M[]) {
    const g = gaps.filter((x) => x.metric === m);
    floors[m] = { units: g.length, maxGap: Math.max(...g.map((x) => x.gap)), medianGap: g.map((x) => x.gap).sort((p, q) => p - q)[g.length >> 1], medianRange: g.flatMap((x) => [x.rangeA, x.rangeB]).sort((p, q) => p - q)[g.length], floor: deriveFloor(g.map((x) => x.gap)) };
  }
  writeFileSync(ROOT + 'results/null-floors.json', JSON.stringify({ rule: `floor = max(${MIN_FLOOR}, ${FACTOR} x largest ratio gap (max/min - 1) of two medians in any null unit, rounded up to a whole percent)`, floors, gaps: gaps.map((x) => ({ ...x, gap: +x.gap.toFixed(4), rangeA: +x.rangeA.toFixed(3), rangeB: +x.rangeB.toFixed(3) })) }, null, 1) + '\n');
  for (const [m, f] of Object.entries(floors)) console.log(m.padEnd(5), `units ${f.units}`, `max gap ${(f.maxGap * 100).toFixed(1)}%`, `median gap ${(f.medianGap * 100).toFixed(1)}%`, `-> floor ${(f.floor * 100).toFixed(0)}%`);
}
