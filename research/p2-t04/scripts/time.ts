// From the repository root, server up (pinned to CPUs 2-3 here): bun research/p2-t04/scripts/time.ts /path/to/node24
// Writes results/timing.json: per cell, the median of the paired ratios full/direct and its bootstrap 95% CI.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";

const node = process.argv[2] ?? "node";
const ROUNDS = 4;
const PAIRS = 6;
const QUERIES = 30000;
const runtimes = [
  { name: "node", bin: node, flags: ["--expose-gc", "--experimental-transform-types", "--no-warnings"] },
  { name: "bun", bin: process.execPath, flags: [] as string[] },
];
let seed = 20261223;
const random = (): number => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const median = (xs: number[]): number => {
  const s = [...xs].sort((x, y) => x - y);
  return (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2;
};
const round = (x: number): number => Math.round(x * 1000) / 1000;
const cells: Record<string, unknown>[] = [];
for (const rt of runtimes) {
  for (const [callers, connections] of [[1, 1], [64, 8]] as const) {
    for (const mode of ["aa", "ab"]) {
      const pairs: { a: { wall: number; cpu: number }; b: { wall: number; cpu: number } }[] = [];
      for (let r = 0; r < ROUNDS; r++) {
        const p = spawnSync("taskset", ["-c", "0,1", rt.bin, ...rt.flags, join(import.meta.dir, "pair.ts"), mode, `${callers}`, `${connections}`, `${QUERIES}`, `${PAIRS}`, `${r}`], { encoding: "utf8", timeout: 600_000 });
        if (p.status !== 0) throw new Error(`${rt.name} ${mode} failed: ${p.status} ${p.stderr}`);
        pairs.push(...JSON.parse(p.stdout).pairs);
      }
      const cell: Record<string, unknown> = { runtime: rt.name, callers, connections, mode, pairs: pairs.length };
      for (const metric of ["wall", "cpu"] as const) {
        const ratios = pairs.map((p) => p.b[metric] / p.a[metric]);
        const boot = Array.from({ length: 10000 }, () => median(ratios.map(() => ratios[Math.floor(random() * ratios.length)]!))).sort((x, y) => x - y);
        cell[metric] = { ratio: round(median(ratios)), low: round(boot[250]!), high: round(boot[9749]!), directUs: round(median(pairs.map((p) => p.a[metric]))), fullUs: round(median(pairs.map((p) => p.b[metric]))) };
      }
      cells.push(cell);
      console.log(JSON.stringify(cell));
    }
  }
}
writeFileSync(join(import.meta.dir, "../results/timing.json"), JSON.stringify({ rounds: ROUNDS, pairsPerRound: PAIRS, queriesPerSegment: QUERIES, clientCpus: "0,1", serverCpus: "2,3", cpu: os.cpus()[0]!.model, vcpu: os.cpus().length, kernel: os.release(), cells }, null, 2) + "\n");
