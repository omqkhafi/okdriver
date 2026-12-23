// `bun tools/gen-protocol/bench/diagnose.ts /path/to/node24` writes diagnostics.json: what the
// allocation windows above the floor are. Explains the results; decides nothing (ADR 070).
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const node = process.argv[2] ?? "node";
const bench = join(import.meta.dirname, "bench.ts");
const flags = ["--expose-gc", "--experimental-transform-types", "--no-warnings", "--max-semi-space-size=1024", "--min-semi-space-size=1024"];
const modes: { [name: string]: Record<string, string> } = {
  "no retained core": { NO_RETAIN: "1" },
  "no retained core, 4x window": { NO_RETAIN: "1", WINDOW_SCALE: "4" },
  "retained core": {},
  "retained core, 4x window": { WINDOW_SCALE: "4" },
};
const out = [];
const cells: [runtime: "node" | "bun", cell: string][] = [["node", "mixed-16k"], ["node", "data-16k"], ["node", "mysql-mixed-16k"], ["bun", "mixed-small"], ["bun", "mysql-mixed-small"]];
for (const [runtime, cell] of cells) {
  for (const [mode, env] of Object.entries(modes)) {
    for (const side of ["hand", "generated"]) {
      const command = runtime === "node" ? [node, ...flags] : [process.execPath];
      const r = spawnSync("taskset", ["-c", "1", ...command, bench, "alloc", cell, side], { encoding: "utf8", env: { ...process.env, ...env, ...(runtime === "bun" ? { BUN_JSC_useGC: "false" } : {}) } });
      if (r.status !== 0) throw new Error(r.stderr);
      const windows = (JSON.parse(r.stdout) as { windows: number[] }).windows.map((w) => Math.round(w * 1000) / 1000);
      out.push({ runtime, cell, mode, side, windows });
      console.log(runtime, cell, mode, side, windows.join(" "));
    }
  }
}
writeFileSync(join(import.meta.dirname, "diagnostics.json"), `${JSON.stringify(out, null, 2)}\n`);
