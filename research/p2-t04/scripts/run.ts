// The allocation gate. From the repository root, with PostgreSQL 19 at OKDRIVER_PG:
//   bun research/p2-t04/scripts/run.ts /path/to/node24
// Writes results/alloc.json and exits non-zero when a cell is over the margin.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const text = readFileSync(join(root, "rules.json"), "utf8");
const sha = createHash("sha256").update(text).digest("hex");
if (!readFileSync(join(root, "results/rules.sha256"), "utf8").startsWith(sha)) throw new Error("rules.json is not the frozen file");
const rules = JSON.parse(text) as { marginBytes: number; run: { scenarios: { callers: number; connections: number }[]; warmup: number; queries: number; windows: number } };

const node = process.argv[2] ?? "node";
const runtimes = [
  { bin: process.execPath, flags: [] as string[], env: { BUN_JSC_useGC: "false" } },
  { bin: node, flags: ["--expose-gc", "--max-semi-space-size=1024", "--min-semi-space-size=1024", "--experimental-transform-types", "--no-warnings"], env: {} },
];
const cells: Record<string, unknown>[] = [];
let over = false;
for (const { bin, flags, env } of runtimes) {
  for (const { callers, connections } of rules.run.scenarios) {
    const one = (side: string) => {
      const r = spawnSync(bin, [...flags, join(import.meta.dir, "alloc.ts"), side, `${callers}`, `${connections}`, `${rules.run.warmup}`, `${rules.run.queries}`, `${rules.run.windows}`], { encoding: "utf8", env: { ...process.env, ...env }, timeout: 300_000 });
      if (r.status !== 0) throw new Error(`${bin} ${side} failed: ${r.status} ${r.stderr}`);
      return JSON.parse(r.stdout) as { runtime: string; bytesPerQuery: number; windows: number[] };
    };
    const direct = one("direct");
    const full = one("full");
    const added = full.bytesPerQuery - direct.bytesPerQuery;
    const pass = added <= rules.marginBytes;
    over ||= !pass;
    cells.push({ runtime: full.runtime, callers, connections, direct: direct.bytesPerQuery, full: full.bytesPerQuery, added, pass, windows: { direct: direct.windows, full: full.windows } });
    console.log(`${full.runtime} ${callers}/${connections}: direct ${direct.bytesPerQuery} B, full ${full.bytesPerQuery} B, added ${added} B, ${pass ? "pass" : "OVER"}`);
  }
}
writeFileSync(join(root, "results/alloc.json"), JSON.stringify({ rulesSha256: sha, marginBytes: rules.marginBytes, cells }, null, 2) + "\n");
process.exit(over ? 1 : 0);
