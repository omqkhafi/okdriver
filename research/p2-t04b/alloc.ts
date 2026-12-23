// Heap bytes per query of the service path, Turso in process (no server's noise): the core called
// directly against `pool.query` of src/entry/turso. One process per side. Counted as in
// research/p2-t04/scripts/alloc.ts. Run by research/p2-t04/scripts/run.ts.
import { connect } from "@tursodatabase/database";
import { createPool, tursoEngine, type TursoConnect, type TursoDatabase } from "../../src/entry/turso/index.ts";

const [side = "", warmupArg = "20000", queriesArg = "20000", windowsArg = "5"] = process.argv.slice(2);
const warmup = Number(warmupArg);
const queries = Number(queriesArg);

const bun = (globalThis as { Bun?: unknown }).Bun !== undefined;
if (bun && process.env.BUN_JSC_useGC !== "false") throw new Error("set BUN_JSC_useGC=false");
let collections = 0;
if (!bun) {
  const { PerformanceObserver } = await import("node:perf_hooks");
  new PerformanceObserver((list) => (collections += list.getEntries().length)).observe({ entryTypes: ["gc"] });
}

const open: TursoConnect = () => connect(":memory:") as unknown as Promise<TursoDatabase>;
const SQL = "SELECT 1 AS a";
let one: () => Promise<{ rows: unknown }>;
let close: () => Promise<void>;
if (side === "direct") {
  const core = tursoEngine(open).newCore({ user: "", password: () => undefined });
  const signal = new AbortController().signal;
  await core.open(signal);
  const statement = { sql: SQL, params: [] };
  one = () => core.query(statement, signal);
  close = () => core.close();
} else if (side === "full") {
  const pool = createPool({ connect: open });
  one = () => pool.query(SQL);
  close = () => pool.close();
} else throw new Error("usage: alloc.ts direct|full warmup queries windows");

const check = JSON.stringify((await one()).rows, (_, v) => (typeof v === "bigint" ? Number(v) : v));
if (check !== (side === "direct" ? "[[1]]" : '[{"a":1}]')) throw new Error(`wrong result ${check}`);
for (let i = 0; i < warmup; i++) await one();

const perQuery: number[] = [];
const gc = (globalThis as { gc?: () => void }).gc;
for (let w = 0; w < Number(windowsArg); w++) {
  if (!bun) {
    if (gc === undefined) throw new Error("node needs --expose-gc");
    gc();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const seen = collections;
  const before = process.memoryUsage();
  for (let i = 0; i < queries; i++) await one();
  const after = process.memoryUsage();
  await new Promise((resolve) => setTimeout(resolve, 20));
  if (collections !== seen) throw new Error("a collection ran inside the window: the figure would be short");
  perQuery.push((after.heapUsed - before.heapUsed + (bun ? 0 : after.arrayBuffers - before.arrayBuffers)) / queries);
}
await close();
perQuery.sort((a, b) => a - b);
console.log(JSON.stringify({ side, runtime: bun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`, bytesPerQuery: Math.round(perQuery[perQuery.length >> 1]!), windows: perQuery.map(Math.round) }));
