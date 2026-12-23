// Report only, no budget: heap bytes per query of `pool.query` on the service path, next to a direct
// call of the same core. Turso in process, so no server's noise is in the figure.
// From the repository root: BUN_JSC_useGC=false bun research/p2-t04b/alloc.ts
import { connect } from "@tursodatabase/database";
import { createPool, tursoEngine, type TursoConnect, type TursoDatabase } from "../../src/entry/turso/index.ts";

if (process.env.BUN_JSC_useGC !== "false") throw new Error("set BUN_JSC_useGC=false");
const WARMUP = 5000;
const QUERIES = 5000;
const WINDOWS = 5;

const open: TursoConnect = () => connect(":memory:") as unknown as Promise<TursoDatabase>;
const core = tursoEngine(open).newCore({ user: "", password: () => undefined });
await core.open(new AbortController().signal);
const pool = createPool({ connect: open });
const statement = { sql: "SELECT 1 AS a", params: [] };
const signal = new AbortController().signal;

async function perQuery(one: () => Promise<unknown>): Promise<number> {
  for (let i = 0; i < WARMUP; i++) await one();
  const windows: number[] = [];
  for (let w = 0; w < WINDOWS; w++) {
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < QUERIES; i++) await one();
    windows.push((process.memoryUsage().heapUsed - before) / QUERIES);
  }
  return Math.round(windows.sort((a, b) => a - b)[WINDOWS >> 1]!);
}

const direct = await perQuery(() => core.query(statement, signal));
const driver = await perQuery(() => pool.query("SELECT 1 AS a"));
console.log(JSON.stringify({ runtime: `bun ${process.versions.bun}`, direct, driver, added: driver - direct }));
await pool.close();
await core.close();
