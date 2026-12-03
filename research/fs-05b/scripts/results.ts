// Terse per-run rows and the aggregated rows the verdict reads. Everything after the raw per-run lines (work/, ignored) is made from
// results/runs.jsonl, which is committed, so the aggregation and the verdict can be re-run from the repository alone.
import { agg } from './core/stats.ts';
export type A3 = [number, number, number];

/** One run, terse. `null` in a metric = no valid value. */
export interface TRun {
  l: string;       // plan label: null-a, null-b, s2, s3, s4, correct
  c: string;       // cell id: rtt|mix|shape|sharing
  k: string;       // config
  p: string;       // load point: closed<N> | open<fraction>
  r: number;       // run index
  thr: number | null; p999: number | null; sp99: number | null; cpu: number | null;
  util: number; ov: 0 | 1; nf: number; fd: number; ns: number; def: number; pu: number;
  rate?: number;
  att: number;     // attempts it took (1 = first try)
  dnf: 0 | 1;      // did not finish after the allowed attempts (rules.json "didNotFinish")
}
export const FIELDS = ['l', 'c', 'k', 'p', 'r', 'thr', 'p999', 'sp99', 'cpu', 'util', 'ov', 'nf', 'fd', 'ns', 'def', 'pu', 'rate', 'att', 'dnf'] as const;
export const toArray = (t: TRun): unknown[] => FIELDS.map((f) => (t as any)[f] ?? null);
export const fromArray = (a: unknown[]): TRun => Object.fromEntries(FIELDS.map((f, i) => [f, a[i]])) as unknown as TRun;

/** One row per (label, cell, config, load point), made from the finished runs. Arrays are [min, median, max] of the finished runs. */
export interface Row {
  l: string; c: string; k: string; p: string;
  n: number;          // runs that finished
  dnf: number;        // runs that did not finish
  retries: number;    // runs that needed more than one attempt
  thr?: A3; p999?: A3; sp99?: A3; cpu: A3;
  util: number;       // median client CPU utilisation
  pu?: number;        // largest proxy CPU utilisation seen
  ov: number;         // overloaded runs (open loop)
  def: number;        // defects summed over the runs
  fd: number;         // fewest completed fast statements in a run
  fo: number;         // fewest fast statements observed (completed plus right-censored)
  rate?: number;
  alias?: boolean;
}
const r4 = (x: number) => (Number.isFinite(x) ? Number(x.toPrecision(4)) : (null as unknown as number));
export const a3 = (x: number[]): A3 => { const a = agg(x); return [r4(a.min), r4(a.med), r4(a.max)]; };

export function rowOf(l: string, c: string, k: string, p: string, runs: TRun[]): Row {
  const fin = runs.filter((r) => !r.dnf);
  const closed = p.startsWith('closed');
  const num = (f: (r: TRun) => number | null) => fin.map(f).filter((x): x is number => x !== null);
  const pu = fin.map((r) => r.pu).reduce((a, b) => Math.max(a, b), 0);
  const rate = runs.find((r) => r.rate)?.rate;
  return {
    l, c, k, p, n: fin.length, dnf: runs.length - fin.length, retries: runs.filter((r) => r.att > 1).length,
    ...(closed ? { thr: a3(num((r) => r.thr)) } : { p999: a3(num((r) => r.p999)), ...(fin.some((r) => r.ns > 0) ? { sp99: a3(num((r) => r.sp99)) } : {}) }),
    cpu: a3(num((r) => r.cpu)),
    util: r4(agg(fin.map((r) => r.util)).med), ...(pu > 0 ? { pu: r4(pu) } : {}),
    ov: fin.filter((r) => r.ov).length, def: fin.reduce((a, r) => a + r.def, 0),
    fd: fin.length ? Math.min(...fin.map((r) => r.fd)) : 0, fo: fin.length ? Math.min(...fin.map((r) => r.nf)) : 0, ...(rate ? { rate } : {}),
  };
}
export function aggregateRuns(runs: TRun[]): Row[] {
  const g = new Map<string, TRun[]>();
  for (const r of runs) { const key = `${r.l}#${r.c}#${r.k}#${r.p}`; (g.get(key) ?? g.set(key, []).get(key)!).push(r); }
  const rows: Row[] = [];
  for (const [key, rs] of g) { const [l, c, k, p] = key.split('#') as [string, string, string, string]; rows.push(rowOf(l, c, k, p, rs)); }
  return rows.sort((a, b) => (a.l + a.c + a.p + a.k).localeCompare(b.l + b.c + b.p + b.k));
}
