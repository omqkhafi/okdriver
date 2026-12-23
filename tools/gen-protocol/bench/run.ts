// `bun tools/gen-protocol/bench/run.ts /path/to/node` writes results.json beside this file. Report only.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import rules from "./rules.json" with { type: "json" };

const node = process.argv[2] ?? "node";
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
  const r = spawnSync(bin, args, { encoding: "utf8", env: { ...process.env, ...env }, timeout: 300_000 });
  if (r.status !== 0) throw new Error(`${bin} ${args.join(" ")}: ${r.status} ${r.stderr}`);
  return JSON.parse(r.stdout) as T;
}
const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2;
};
/** 95% percentile bootstrap of the median, seeded. */
function interval(v: number[]): [number, number] {
  let a = 1;
  const random = (): number => (a = (a * 48271) % 2147483647) / 2147483647;
  const medians = Array.from({ length: 4000 }, () => median(v.map(() => v[Math.floor(random() * v.length)]!))).sort((x, y) => x - y);
  return [medians[100]!, medians[3899]!];
}
const round = (x: number): number => Math.round(x * 1000) / 1000;

const cells = [];
for (const runtime of runtimes) {
  for (const cell of rules.cells) {
    const runs = Array.from({ length: rules.timing.processes }, () => run<{ ratios: number[]; aa: number[]; nsPerMessage: { hand: number[]; generated: number[] } }>(runtime.bin, [...runtime.flags, bench, "time", cell]));
    const ratios = runs.flatMap((r) => r.ratios);
    const aa = runs.flatMap((r) => r.aa);
    const bytes = (side: string): number => median(run<{ windows: number[] }>(runtime.bin, [...runtime.flags, ...runtime.allocFlags, bench, "alloc", cell, side], runtime.allocEnv).windows);
    const hand = bytes("hand");
    const generated = bytes("generated");
    const result = {
      runtime: runtime.name,
      cell,
      nsPerMessage: { hand: round(median(runs.flatMap((r) => r.nsPerMessage.hand))), generated: round(median(runs.flatMap((r) => r.nsPerMessage.generated))) },
      ratio: round(median(ratios)),
      ratio95: interval(ratios).map(round),
      aa: round(median(aa)),
      aa95: interval(aa).map(round),
      withinNoise: median(ratios) <= Math.max(1.05, interval(aa)[1]),
      bytesPerMessage: { hand: round(hand), generated: round(generated) },
      allocationPass: generated <= hand + 1,
    };
    cells.push(result);
    console.log(JSON.stringify(result));
  }
}
const sha = createHash("sha256").update(readFileSync(join(import.meta.dirname, "rules.json"))).digest("hex");
writeFileSync(join(import.meta.dirname, "results.json"), `${JSON.stringify({ rulesSha256: sha, cells }, null, 2)}\n`);
