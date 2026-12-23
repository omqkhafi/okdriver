// `bun tools/gen-protocol/bench/run.ts /path/to/node <postgres|mysql-family> [cell prefix] [alloc]` writes results-3-*.json beside this file.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import rules from "./rules-3.json" with { type: "json" };

const node = process.argv[2] ?? "node";
const engine = (process.argv[3] ?? "postgres") as keyof typeof rules.cells;
/** A prefix of the cell names, to run a family in parts. */
const only = process.argv[4] ?? "";
/** Allocation alone: the blocking check. */
const allocOnly = process.argv[5] === "alloc";
const bench = join(import.meta.dirname, "bench.ts");
const runtimes = [
  { name: `bun ${Bun.version}`, bin: process.execPath, flags: [] as string[], allocFlags: [] as string[], allocEnv: { BUN_JSC_useGC: "false" } },
  {
    name: `node ${spawnSync(node, ["-v"], { encoding: "utf8" }).stdout.trim()}`,
    bin: node,
    flags: ["--expose-gc", "--experimental-transform-types", "--no-warnings"],
    allocFlags: ["--max-semi-space-size=1024", "--min-semi-space-size=1024"],
    allocEnv: {},
  },
];
function run<T>(bin: string, args: string[], env: Record<string, string> = {}): T {
  // One CPU, the same for every process.
  const r = spawnSync("taskset", ["-c", "1", bin, ...args], { encoding: "utf8", env: { ...process.env, ...env }, timeout: 300_000 });
  if (r.status !== 0) throw new Error(`${bin} ${args.join(" ")}: ${r.status} ${r.stderr}`);
  return JSON.parse(r.stdout) as T;
}
const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2;
};
/** 95% percentile bootstrap of the median: processes, then pairs within a process. Seeded. */
function interval(runs: number[][]): [number, number] {
  let a = 1;
  const random = (): number => (a = (a * 48271) % 2147483647) / 2147483647;
  const pick = <T>(v: T[]): T => v[Math.floor(random() * v.length)]!;
  const { resamples } = rules.timing.interval;
  const medians = Array.from({ length: resamples }, () => median(runs.flatMap(() => { const run = pick(runs); return run.map(() => pick(run)); }))).sort((x, y) => x - y);
  return [medians[Math.floor(resamples * 0.025)]!, medians[Math.ceil(resamples * 0.975) - 1]!];
}
const round = (x: number): number => Math.round(x * 1000) / 1000;

const cells = [];
for (const runtime of runtimes) {
  for (const cell of rules.cells[engine].filter((c) => c.startsWith(only))) {
    const runs = Array.from({ length: allocOnly ? 0 : rules.timing.processes }, (_, i) => run<{ ratios: number[]; aa: number[]; nsPerMessage: { hand: number[]; generated: number[] } }>(runtime.bin, [...runtime.flags, bench, "time", cell, String(i % 2)]));
    const windows = (side: string): number[] => Array.from({ length: rules.allocation.processesPerSide }, () => run<{ windows: number[] }>(runtime.bin, [...runtime.flags, ...runtime.allocFlags, bench, "alloc", cell, side], runtime.allocEnv).windows).flat();
    const hand = windows("hand");
    const generated = windows("generated");
    const planted = windows("planted");
    const timing = (): object => {
      const aa95 = interval(runs.map((r) => r.aa));
      return {
        nsPerMessage: { hand: round(median(runs.flatMap((r) => r.nsPerMessage.hand))), generated: round(median(runs.flatMap((r) => r.nsPerMessage.generated))) },
        ratio: round(median(runs.flatMap((r) => r.ratios))),
        ratio95: interval(runs.map((r) => r.ratios)).map(round),
        aa: round(median(runs.flatMap((r) => r.aa))),
        aa95: aa95.map(round),
        aaPass: aa95[1] - aa95[0] <= 0.1,
      };
    };
    const limit = median(hand) + 0.5;
    const result = {
      runtime: runtime.name,
      cell,
      bytesPerMessage: { hand: round(median(hand)), generated: round(median(generated)), planted: round(median(planted)) },
      allocationPass: median(generated) <= limit,
      controlSeen: median(planted) > limit,
      ...(allocOnly ? {} : timing()),
      windows: { hand: hand.map(round), generated: generated.map(round), planted: planted.map(round) },
    };
    cells.push(result);
    console.log(JSON.stringify({ ...result, windows: undefined }));
  }
}
const sha = createHash("sha256").update(readFileSync(join(import.meta.dirname, "rules-3.json"))).digest("hex");
writeFileSync(join(import.meta.dirname, `results-3-${only === "" ? engine : only.replace(/-$/, "")}${allocOnly ? "-alloc" : ""}.json`), `${JSON.stringify({ rulesSha256: sha, cells }, null, 2)}\n`);
