// Copied from research/fs-19/scripts/lib/tally.ts (field comments reworded).
// Counting and summarising, kept apart from the sockets so that `bun test` can check it.
export interface Trial {
  sent: boolean;
  /** The target itself was interrupted (error 1317, or SLEEP returning 1). */
  onTarget?: boolean;
  /** An interrupt seen by a statement after the target (the next statement or the sentinel). */
  late?: boolean;
  /** An interrupt on the marker statement only. */
  absorbed?: boolean;
  cancelClosed?: boolean;
  connLost?: boolean;
  /** The target's answer to the dispatch of the next statement. */
  addedMs?: number;
  cancelMs?: number;
}

export interface Tally {
  trials: number; sent: number; notSent: number; onTarget: number; late: number; absorbed: number; noEffect: number;
  cancelNotClosed: number; connLost: number;
  addedMs: { p50: number; p99: number; max: number } | null;
  cancelMs: { p50: number; p99: number; max: number } | null;
}

export function percentiles(xs: number[]): { p50: number; p99: number; max: number } | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]! * 100) / 100;
  return { p50: at(0.5), p99: at(0.99), max: at(1) };
}

export function tally(trials: Trial[]): Tally {
  const sent = trials.filter((t) => t.sent);
  const n = (f: (t: Trial) => boolean | undefined) => sent.filter(f).length;
  return {
    trials: trials.length,
    sent: sent.length,
    notSent: trials.length - sent.length,
    onTarget: n((t) => t.onTarget),
    late: n((t) => t.late),
    absorbed: n((t) => t.absorbed),
    noEffect: n((t) => !t.onTarget && !t.late && !t.absorbed),
    cancelNotClosed: n((t) => t.cancelClosed === false),
    connLost: trials.filter((t) => t.connLost).length,
    addedMs: percentiles(sent.flatMap((t) => (t.addedMs === undefined ? [] : [t.addedMs]))),
    cancelMs: percentiles(sent.flatMap((t) => (t.cancelMs === undefined ? [] : [t.cancelMs]))),
  };
}

/** Seeded generator (mulberry32), so a run's offsets can be repeated. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
