// rtt-aware: depth cap from the measured round trip and service time, least-in-flight placement.
// rtt = minimum latency over the last WINDOW statements that were written to an idle connection.
// svc = EWMA (weight ALPHA) of the gap between consecutive completions when the statement queued behind another.
// cap = ceil(rtt / svc) + 1 (enough statements to cover the round trip), at most DMAX; INIT until both are known.
import type { Policy, PolicyFactory } from './types.ts';
export const CONSTANTS = { ALPHA: 0.05, DMAX: 128, INIT: 2, WINDOW: 64 } as const;
export const create: PolicyFactory = (_clock, _n, opts): Policy => {
  const dmax = opts?.DMAX ?? CONSTANTS.DMAX;
  // FS-05c: rtt-aware:<DMAX> runs the same policy with another depth limit. FS-05d: rtt-aware:<DMAX>:floor<N> puts a floor under the limit, limit = clamp(ceil(rtt / svc) + 1, N, DMAX),
  // and the limit before both estimates exist is max(N, INIT). Without the option (floor 1) the policy is as it was.
  const minCap = opts?.MINCAP ?? 1;
  const ring = new Float64Array(CONSTANTS.WINDOW).fill(Infinity);
  let at = 0;
  let svc = NaN;
  let cap: number = Math.max(minCap, CONSTANTS.INIT);
  return {
    name: dmax === CONSTANTS.DMAX && minCap === 1 ? 'rtt-aware' : `rtt-aware:${dmax}${minCap > 1 ? `:floor${minCap}` : ''}`,
    cap: () => cap,
    probe: () => ({ cap, rtt: (() => { let r = Infinity; for (let i = 0; i < CONSTANTS.WINDOW; i++) if (ring[i]! < r) r = ring[i]!; return r; })(), svc }),
    pick(eligible) {
      let best = eligible[0]!;
      for (const c of eligible) if (c.inFlight < best.inFlight) best = c;
      return best;
    },
    onComplete(_c, k) {
      if (k.sentIdle) { ring[at++ % CONSTANTS.WINDOW] = k.doneAt - k.sentAt; }
      else if (k.sentAt < k.prevDoneAt) {
        const gap = k.doneAt - k.prevDoneAt;
        svc = Number.isNaN(svc) ? gap : svc + CONSTANTS.ALPHA * (gap - svc);
      }
      let rtt = Infinity;
      for (let i = 0; i < CONSTANTS.WINDOW; i++) if (ring[i]! < rtt) rtt = ring[i]!;
      if (Number.isFinite(rtt) && svc > 0) cap = Math.max(minCap, 1, Math.min(dmax, Math.ceil(rtt / svc) + 1));
    },
  };
};
