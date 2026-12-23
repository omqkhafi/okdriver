// The statistics of the frozen rule (rules.json). Pure; tested by stats.test.ts.
export type Verdict = "pass" | "measurable" | "inconclusive";
export interface Rule { maxUpper: number; maxLogWidthValue: number }
export interface Interval { median: number; lo: number; hi: number }

export function median(a: readonly number[]): number {
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function mulberry32(a: number): () => number {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Median of the paired ratios with a percentile bootstrap interval. `clusters` holds the ratios of one
 * process each. A resample draws processes with replacement, then pairs within each drawn process, so
 * that what differs between processes (JIT decisions, placement) widens the interval.
 */
export function bootstrap(clusters: readonly (readonly number[])[], resamples: number, seed: number, level = 0.95): Interval {
  const rnd = mulberry32(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
  const meds = new Array<number>(resamples);
  for (let r = 0; r < resamples; r++) {
    const sample: number[] = [];
    for (let c = 0; c < clusters.length; c++) {
      const cl = pick(clusters);
      for (let k = 0; k < cl.length; k++) sample.push(pick(cl));
    }
    meds[r] = median(sample);
  }
  meds.sort((x, y) => x - y);
  const at = (q: number): number => meds[Math.min(resamples - 1, Math.max(0, Math.floor(q * resamples)))]!;
  return { median: median(clusters.flat()), lo: at((1 - level) / 2), hi: at(1 - (1 - level) / 2) };
}

/** The width of the interval of the log ratio: the same relative noise is the same width at any ratio. */
export const logWidth = (i: Interval): number => Math.log(i.hi) - Math.log(i.lo);

/** One cell (runtime, scenario, metric) of one step. The width gate comes first. */
export function judge(i: Interval, rule: Rule): Verdict {
  if (logWidth(i) > rule.maxLogWidthValue) return "inconclusive";
  if (i.hi <= rule.maxUpper) return "pass";
  if (i.lo > rule.maxUpper) return "measurable";
  return "inconclusive";
}

/** The A/A null check of one cell: the interval contains 1.00 and passes the width gate. */
export function nullHolds(i: Interval, rule: Rule): boolean {
  return i.lo <= 1 && i.hi >= 1 && logWidth(i) <= rule.maxLogWidthValue;
}

/** A step over several cells: any measurable cell makes it measurable; it passes only if every cell passes. */
export function combine(cells: readonly Verdict[]): Verdict {
  if (cells.includes("measurable")) return "measurable";
  return cells.length > 0 && cells.every((c) => c === "pass") ? "pass" : "inconclusive";
}
