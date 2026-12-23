// Diagnosis after the recorded runs. Nothing here enters a verdict.
//   long     the after steps that were over 1.05, with segments five times longer (re-JIT after fresh
//            connections is then a smaller share of each segment)
//   split    the redesigned core's encode and decode, each alone in the direct client, long segments
//   wrapper  a4 behind the harness's async function, against a5: the driver's part of step s5
// bun research/fs-01c/scripts/sensitivity.ts bun|node <node binary or -> [split]   (split appends)
import { spawnSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./frozen.ts";

const [runtime, nodeBin, only] = process.argv.slice(2);
const bin = runtime === "bun" ? process.execPath : (nodeBin ?? "node");
const flags = runtime === "bun" ? [] : ["--expose-gc", "--experimental-transform-types", "--no-warnings"];
const out = join(ROOT, `results/sensitivity-${runtime}.jsonl`);
if (only !== "split") writeFileSync(out, "");
const long = ["--s1", "15000", "--w1", "2500", "--s2", "50000", "--w2", "5000"];
const frozen = ["--s1", "3000", "--w1", "500", "--s2", "10000", "--w2", "1000"];
const runs: [string, string, string, string[]][] = [
  ["long", "1-direct", "1-direct", long],
  ["long", "1-direct", "a2-wirecore", long],
  ["long", "a4-coord-pool", "a5-full", long],
  ["long", "1-direct", "a5-full", long],
  ["wrapper", "a4-wrapped", "a5-full", frozen],
  ["split", "1-direct", "x-after-encode", long],
  ["split", "1-direct", "x-after-decode", long],
];
for (let proc = 0; proc < 4; proc++) {
  for (const [kind, base, rung, size] of runs) {
    if (only === "split" ? kind !== "split" : kind === "split") continue;
    const r = spawnSync("taskset", ["-c", "0,1", bin, ...flags, join(ROOT, "scripts/pair.ts"), "--base", base, "--rung", rung, "--proc", String(proc), "--pairs", "8", ...size], { encoding: "utf8", maxBuffer: 1 << 24, timeout: 300_000 });
    if (r.status !== 0) throw new Error(`${runtime} ${base}>${rung} failed: ${r.stderr}`);
    for (const line of r.stdout.trim().split("\n")) appendFileSync(out, JSON.stringify({ kind, ...JSON.parse(line) }) + "\n");
  }
}
