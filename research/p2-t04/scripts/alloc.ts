// Heap bytes per query: the direct client against the whole path (pool.query of src/entry/postgres).
// One process per (side, scenario). Rules: ../rules.json. Run all of it with run.ts.
import { createPool } from "../../../src/entry/postgres/index.ts";
import { DirectPg } from "./direct-pg.ts";

const [side = "", callersArg = "1", connectionsArg = "1", warmupArg = "20000", queriesArg = "20000", windowsArg = "5"] = process.argv.slice(2);
const callers = Number(callersArg);
const connections = Number(connectionsArg);
const warmup = Number(warmupArg);
const queries = Number(queriesArg);
const [host = "127.0.0.1", port = "55440"] = (process.env.OKDRIVER_PG ?? "127.0.0.1:55440/postgres/okd").split("/")[0]!.split(":");
const [, user = "postgres", database = "okd"] = (process.env.OKDRIVER_PG ?? "127.0.0.1:55440/postgres/okd").split("/");

const bun = (globalThis as { Bun?: unknown }).Bun !== undefined;
if (bun && process.env.BUN_JSC_useGC !== "false") throw new Error("set BUN_JSC_useGC=false");

/** Bytes asked of the Buffer allocators, which Bun's heapUsed does not count. */
let asked = 0;
if (bun) {
  const { alloc, allocUnsafe, from } = Buffer;
  Buffer.alloc = ((size: number, ...rest: []) => ((asked += size), alloc(size, ...rest))) as typeof Buffer.alloc;
  Buffer.allocUnsafe = ((size: number) => ((asked += size), allocUnsafe(size))) as typeof Buffer.allocUnsafe;
  Buffer.from = ((...args: Parameters<typeof from>) => {
    const out = from(...args);
    // A view over an existing ArrayBuffer asks for nothing.
    if (typeof args[0] !== "object" || !(args[0] instanceof ArrayBuffer)) asked += out.length;
    return out;
  }) as typeof Buffer.from;
}

let collections = 0;
if (!bun) {
  const { PerformanceObserver } = await import("node:perf_hooks");
  new PerformanceObserver((list) => (collections += list.getEntries().length)).observe({ entryTypes: ["gc"] });
}

const values = Array.from({ length: queries }, (_, i) => 2n ** 53n + BigInt(i));
const params = values.map((v) => Object.freeze([v]));
type One = (i: number) => Promise<unknown>;
const workers: One[] = [];
let close: () => void | Promise<void>;
if (side === "direct") {
  // A direct client has no pool: callers take connections in turn, one statement at a time on each.
  const all = await Promise.all(Array.from({ length: connections }, () => DirectPg.connect(host, Number(port), user, database)));
  const free = [...all];
  const waiting: ((c: DirectPg) => void)[] = [];
  close = () => all.forEach((c) => c.close());
  if (callers <= connections) for (let w = 0; w < callers; w++) workers.push((i) => all[w]!.query(values[i]!));
  else
    for (let w = 0; w < callers; w++)
      workers.push(async (i) => {
        const c = free.pop() ?? (await new Promise<DirectPg>((resolve) => waiting.push(resolve)));
        const value = await c.query(values[i]!);
        const next = waiting.shift();
        if (next === undefined) free.push(c);
        else next(c);
        return value;
      });
} else if (side === "full") {
  const pool = createPool({ endpoint: { host, port: Number(port) }, credentials: { user, database }, max: connections });
  close = () => pool.close();
  for (let w = 0; w < callers; w++) workers.push((i) => pool.query("SELECT $1::int8", params[i]!));
} else throw new Error("usage: alloc.ts direct|full callers connections warmup queries windows");

async function drive(total: number): Promise<void> {
  let next = 0;
  await Promise.all(
    workers.map(async (one) => {
      while (next < total) await one(next++ % queries);
    }),
  );
}

const check = await workers[0]!(7);
const got = side === "direct" ? (check as bigint) : ((check as { rows: { int8: bigint }[] }).rows[0]!.int8 as bigint);
if (got !== values[7]) throw new Error(`wrong result ${String(got)}`);
await drive(warmup);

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
  const askedBefore = asked;
  await drive(queries);
  const askedAfter = asked;
  const after = process.memoryUsage();
  await new Promise((resolve) => setTimeout(resolve, 20));
  if (collections !== seen) throw new Error("a collection ran inside the window: the figure would be short");
  const buffers = bun ? askedAfter - askedBefore : after.arrayBuffers - before.arrayBuffers;
  perQuery.push((after.heapUsed - before.heapUsed + buffers) / queries);
}
await close();
perQuery.sort((a, b) => a - b);
console.log(JSON.stringify({ side, callers, connections, runtime: bun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`, bytesPerQuery: Math.round(perQuery[perQuery.length >> 1]!), windows: perQuery.map(Math.round) }));
