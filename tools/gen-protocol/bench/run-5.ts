// `bun tools/gen-protocol/bench/run-5.ts /path/to/node24 <postgres|mysql-family>`: one run under
// rules-5.json. Writes results-5-<family>.json beside this file.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import rules from "./rules-5.json" with { type: "json" };

const node = process.argv[2] ?? "node";
const family = process.argv[3] as keyof typeof rules.cells;
if (rules.cells[family] === undefined) throw new Error("usage: run-5.ts <node> <postgres|mysql-family>");
const bench = join(import.meta.dirname, "alloc-5.ts");
const runtimes = [
  { name: `bun ${Bun.version}`, bin: process.execPath, flags: [] as string[], env: { BUN_JSC_useGC: "false" } },
  { name: `node ${spawnSync(node, ["-v"], { encoding: "utf8" }).stdout.trim()}`, bin: node, flags: ["--expose-gc", "--experimental-transform-types", "--no-warnings", "--max-semi-space-size=1024", "--min-semi-space-size=1024"], env: {} },
];
const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2;
};
const round = (x: number): number => Math.round(x * 1000) / 1000;

const cells = [];
for (const runtime of runtimes) {
  for (const cell of rules.cells[family]) {
    const one = (side: "hand" | "generated" | "planted"): number[] => {
      // One CPU, the same for every process.
      const r = spawnSync("taskset", ["-c", "1", runtime.bin, ...runtime.flags, bench, cell, side], { encoding: "utf8", env: { ...process.env, ...runtime.env }, timeout: 600_000 });
      if (r.status !== 0) throw new Error(`${runtime.name} ${cell} ${side}: ${r.status} ${r.stderr}`);
      return (JSON.parse(r.stdout) as { windows: number[] }).windows;
    };
    const compare = (other: "generated" | "hand" | "planted") => {
      const windows = { hand: [] as number[], other: [] as number[] };
      for (let i = 0; i < rules.allocation.processesPerSide; i++) {
        windows.hand.push(...one("hand"));
        windows.other.push(...one(other));
      }
      return { hand: median(windows.hand), other: median(windows.other), windows: { hand: windows.hand.map(round), other: windows.other.map(round) } };
    };
    const verdict = compare("generated");
    const aa = compare("hand");
    const control = compare("planted");
    const result = {
      runtime: runtime.name,
      cell,
      hand: round(verdict.hand),
      generated: round(verdict.other),
      difference: round(verdict.other - verdict.hand),
      aaSpread: round(Math.abs(aa.other - aa.hand)),
      plantedDifference: round(control.other - control.hand),
      pass: verdict.other - verdict.hand <= 1.0,
      aaOk: Math.abs(aa.other - aa.hand) <= 0.3,
      controlSeen: control.other - control.hand > 1.0,
      windows: { generated: verdict.windows, aa: aa.windows, planted: control.windows },
    };
    cells.push(result);
    console.log(JSON.stringify({ ...result, windows: undefined }));
  }
}
const sha = createHash("sha256").update(readFileSync(join(import.meta.dirname, "rules-5.json"))).digest("hex");
const valid = cells.every((c) => c.aaOk && c.controlSeen);
const verdict = !valid ? "void" : cells.every((c) => c.pass) ? "pass" : "fail";
writeFileSync(join(import.meta.dirname, `results-5-${family}.json`), `${JSON.stringify({ rulesSha256: sha, verdict, cells }, null, 2)}\n`);
console.log(family, verdict);
