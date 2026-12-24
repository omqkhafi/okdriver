// The allocation gate. From the repository root, with PostgreSQL 19 at OKDRIVER_PG, MySQL 8.4 at
// OKDRIVER_MYSQL and MariaDB 11.4 at OKDRIVER_MARIADB (host:port/user/database):
//   bun research/p2-t04/scripts/run.ts /path/to/node24
// Writes results/alloc.json and exits non-zero when a cell is over its margin. The MySQL-family cells
// are frozen in ../rules-mysql.json. The service cells (ADR 071) need no server; their rules are
// ../../p2-t04b/rules.json, frozen the same way. How a cell is judged, five fresh processes per side with
// the sides alternating and the median process, is ../rules-processes.json.
// `--only <text>` runs the cells whose label holds the text ("node mysql 1/1") and writes no result file.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
function frozen<T>(file: string, hashFile: string): { sha: string; rules: T } {
  const text = readFileSync(file, "utf8");
  const sha = createHash("sha256").update(text).digest("hex");
  if (!readFileSync(hashFile, "utf8").startsWith(sha)) throw new Error(`${file} is not the frozen file`);
  return { sha, rules: JSON.parse(text) as T };
}
const own = <T>(name: string) => frozen<T>(join(root, `${name}.json`), join(root, `results/${name}.sha256`));
type Wire = { marginBytes: number; run: { scenarios: { callers: number; connections: number }[]; warmup: number; queries: number; windows: number } };
type Service = { marginBytes: { bun: number; node: number }; run: { warmup: number; queries: number; windows: number } };
const pg = own<Wire>("rules");
const my = own<Wire>("rules-mysql");
const service = frozen<Service>(join(root, "../p2-t04b/rules.json"), join(root, "../p2-t04b/rules.sha256"));
const method = own<{ processes: number }>("rules-processes");
const PROCESSES = method.rules.processes;

const args = process.argv.slice(2);
const at = args.indexOf("--only");
const only = at === -1 ? undefined : args.splice(at, 2)[1];
if (at !== -1 && only === undefined) throw new Error("--only needs a text");
const node = args[0] ?? "node";
const runtimes = [
  { name: "bun", bin: process.execPath, flags: [] as string[], env: { BUN_JSC_useGC: "false" } },
  { name: "node", bin: node, flags: ["--expose-gc", "--max-semi-space-size=1024", "--min-semi-space-size=1024", "--experimental-transform-types", "--no-warnings"], env: {} },
];
type Runtime = (typeof runtimes)[number];
type Process = { runtime: string; bytesPerQuery: number; windows: number[] };

const cells: Record<string, unknown>[] = [];
let over = false;
/** One cell of the gate: `argv` is the harness and its arguments, with the side left out at `sideAt`. */
function cell(of: Runtime, label: string, argv: string[], sideAt: number, marginBytes: number, about: Record<string, unknown>): void {
  if (only !== undefined && !`${of.name} ${label}`.includes(only)) return;
  const one = (side: string): Process => {
    const r = spawnSync(of.bin, [...of.flags, ...argv.toSpliced(sideAt, 0, side)], { encoding: "utf8", env: { ...process.env, ...of.env }, timeout: 300_000 });
    if (r.status !== 0) throw new Error(`${of.bin} ${label} ${side} failed: ${r.status} ${r.stderr}`);
    return JSON.parse(r.stdout) as Process;
  };
  const sides = { direct: [] as Process[], full: [] as Process[] };
  for (let i = 0; i < PROCESSES; i++) for (const side of ["direct", "full"] as const) sides[side].push(one(side));
  const figure = (runs: Process[]) => {
    const sorted = runs.map((r) => r.bytesPerQuery).sort((a, b) => a - b);
    return { median: sorted[sorted.length >> 1]!, low: sorted[0]!, high: sorted.at(-1)! };
  };
  const direct = figure(sides.direct);
  const full = figure(sides.full);
  const added = full.median - direct.median;
  const pass = added <= marginBytes;
  over ||= !pass;
  const runtime = sides.full[0]!.runtime;
  const processes = (runs: Process[]) => runs.map(({ bytesPerQuery, windows }) => ({ bytesPerQuery, windows }));
  cells.push({ ...about, runtime, direct: direct.median, full: full.median, added, marginBytes, pass, spread: { direct: [direct.low, direct.high], full: [full.low, full.high] }, processes: { direct: processes(sides.direct), full: processes(sides.full) } });
  const shown = (f: { median: number; low: number; high: number }) => `${f.median} B (${f.low}-${f.high})`;
  console.log(`${runtime} ${label}: direct ${shown(direct)}, full ${shown(full)}, added ${added} B of ${marginBytes}, ${pass ? "pass" : "OVER"}`);
}

const size = (r: Wire["run"]) => [`${r.warmup}`, `${r.queries}`, `${r.windows}`];
for (const of of runtimes) {
  for (const { callers, connections } of pg.rules.run.scenarios) {
    const argv = [join(import.meta.dir, "alloc.ts"), `${callers}`, `${connections}`, ...size(pg.rules.run)];
    cell(of, `postgres ${callers}/${connections}`, argv, 1, pg.rules.marginBytes, { cell: "postgres", callers, connections, rulesSha256: pg.sha });
  }
}
// The MySQL-family cells.
for (const engine of ["mysql", "mariadb"]) {
  for (const of of runtimes) {
    for (const { callers, connections } of my.rules.run.scenarios) {
      const argv = [join(import.meta.dir, "alloc-mysql.ts"), engine, `${callers}`, `${connections}`, ...size(my.rules.run)];
      cell(of, `${engine} ${callers}/${connections}`, argv, 2, my.rules.marginBytes, { cell: engine, callers, connections, rulesSha256: my.sha });
    }
  }
}
// The service cell: Turso in process, one caller, the core called directly against pool.query.
for (const of of runtimes) {
  const { warmup, queries, windows } = service.rules.run;
  const argv = [join(root, "../p2-t04b/alloc.ts"), `${warmup}`, `${queries}`, `${windows}`];
  cell(of, "service turso", argv, 1, service.rules.marginBytes[of.name as "bun" | "node"], { cell: "service turso", callers: 1, connections: 1, rulesSha256: service.sha });
}
if (cells.length === 0) throw new Error(`no cell matches ${only}`);
if (only === undefined) writeFileSync(join(root, "results/alloc.json"), JSON.stringify({ processesRulesSha256: method.sha, processesPerSide: PROCESSES, cells }, null, 2) + "\n");
process.exit(over ? 1 : 0);
