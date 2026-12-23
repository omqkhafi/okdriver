// One process of the paired ladder: one rung (side A) against the next (side B), back to back, order
// alternating per pair (ABBA). For the A/A null check side B is the direct rung too. Both scenarios.
// Runs on Bun and on Node 24 (--experimental-transform-types). Prints one JSON line per scenario.
import { open, type Rung, type Runner } from "./rungs.ts";

const arg = (k: string, d: string): string => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1]! : d; };
const PORT = Number(arg("port", "55440"));
const BASE_RUNG = arg("base", "1-direct") as Rung; // side A
const RUNG = arg("rung", "1-direct") as Rung; // side B; direct against direct is the A/A null check
const PROC = Number(arg("proc", "0"));
const PAIRS = Number(arg("pairs", "16"));
const GC = arg("gc", "1") === "1";
const BASE = 2n ** 53n;

const scenarios = [
  { id: 1, conns: 1, callers: 1, n: Number(arg("s1", "3000")), warm: Number(arg("w1", "500")) },
  { id: 2, conns: 8, callers: 64, n: Number(arg("s2", "10000")), warm: Number(arg("w2", "1000")) },
];

const g = globalThis as { Bun?: { version: string; gc(force: boolean): void }; gc?: () => void };
const collect = (): void => { if (!GC) return; if (g.Bun !== undefined) g.Bun.gc(true); else if (g.gc !== undefined) g.gc(); else throw new Error("node needs --expose-gc"); };
const runtime = g.Bun !== undefined ? `bun ${g.Bun.version}` : `node ${process.versions.node}`;

async function drive(r: Runner, total: number, callers: number, from: number): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => { while (next < total) { const i = from + next++; await r.query(i); } };
  await Promise.all(Array.from({ length: callers }, worker));
}

type Scenario = (typeof scenarios)[number];
/** Fresh connections, warm-up, then the timed segment. Returns microseconds per query. */
async function segment(rung: Rung, sc: Scenario, n: number): Promise<{ wall: number; cpu: number }> {
  const runner = await open(rung, PORT, sc.conns);
  try {
    await drive(runner, sc.warm, sc.callers, 0);
    collect();
    const c0 = process.cpuUsage();
    const t0 = performance.now();
    await drive(runner, n, sc.callers, sc.warm);
    const wall = performance.now() - t0;
    const cpu = process.cpuUsage(c0);
    const got = await runner.query(7);
    if (got !== BASE + 7n) throw new Error(`${rung}: wrong result ${String(got)}`);
    const r3 = (x: number): number => Math.round(x * 1000) / 1000;
    return { wall: r3((wall * 1000) / n), cpu: r3((cpu.user + cpu.system) / n) };
  } finally {
    await runner.close();
  }
}

for (const sc of scenarios) {
  // Process warm-up, discarded: both sides reach the optimising tier before the first pair.
  for (let k = 0; k < 2; k++) { await segment(BASE_RUNG, sc, sc.n * 2); await segment(RUNG, sc, sc.n * 2); }
  const pairs: { first: "A" | "B"; a: { wall: number; cpu: number }; b: { wall: number; cpu: number } }[] = [];
  for (let k = 0; k < PAIRS; k++) {
    const first = (k + PROC) % 2 === 0 ? "A" : "B";
    const x = await segment(first === "A" ? BASE_RUNG : RUNG, sc, sc.n);
    const y = await segment(first === "A" ? RUNG : BASE_RUNG, sc, sc.n);
    pairs.push(first === "A" ? { first, a: x, b: y } : { first, a: y, b: x });
  }
  console.log(JSON.stringify({ runtime, base: BASE_RUNG, rung: RUNG, proc: PROC, scenario: sc.id, pairs }));
}
