// Heap bytes per query on MySQL or MariaDB: the direct client against the whole path (pool.query of
// src/entry/<engine>). One process per (engine, side, scenario). Rules: ../rules-mysql.json. Run all of
// it with run.ts. The counting is alloc.ts's, which is left as it is.
import { DirectMysql } from "./direct-mysql.ts";

const [engine = "", side = "", callersArg = "1", connectionsArg = "1", warmupArg = "20000", queriesArg = "20000", windowsArg = "5"] = process.argv.slice(2);
const callers = Number(callersArg);
const connections = Number(connectionsArg);
const warmup = Number(warmupArg);
const queries = Number(queriesArg);
if (engine !== "mysql" && engine !== "mariadb") throw new Error("usage: alloc-mysql.ts mysql|mariadb direct|full callers connections warmup queries windows");
const at = process.env[`OKDRIVER_${engine.toUpperCase()}`] ?? `127.0.0.1:${engine === "mysql" ? 55306 : 55307}/root/okd`;
const [address = "", user = "", database = ""] = at.split("/");
const [host = "127.0.0.1", port = "3306"] = address.split(":");
const { createPool } = engine === "mysql" ? await import("../../../src/entry/mysql/index.ts") : await import("../../../src/entry/mariadb/index.ts");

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
const statements = values.map((v) => `SELECT CAST(${v} AS SIGNED) AS v`);
const NONE = Object.freeze([]);
type One = (i: number) => Promise<unknown>;
const workers: One[] = [];
let close: () => void | Promise<void>;
if (side === "direct") {
  // A direct client has no pool: callers take connections in turn, one statement at a time on each.
  const all = await Promise.all(Array.from({ length: connections }, () => DirectMysql.connect(host, Number(port), user, database)));
  const free = [...all];
  const waiting: ((c: DirectMysql) => void)[] = [];
  close = () => all.forEach((c) => c.close());
  if (callers <= connections) for (let w = 0; w < callers; w++) workers.push((i) => all[w]!.query(statements[i]!));
  else
    for (let w = 0; w < callers; w++)
      workers.push(async (i) => {
        const c = free.pop() ?? (await new Promise<DirectMysql>((resolve) => waiting.push(resolve)));
        const value = await c.query(statements[i]!);
        const next = waiting.shift();
        if (next === undefined) free.push(c);
        else next(c);
        return value;
      });
} else if (side === "full") {
  const pool = createPool({ endpoint: { host, port: Number(port) }, credentials: { user, database }, max: connections });
  close = () => pool.close();
  for (let w = 0; w < callers; w++) workers.push((i) => pool.query(statements[i]!, NONE));
} else throw new Error("usage: alloc-mysql.ts mysql|mariadb direct|full callers connections warmup queries windows");

async function drive(total: number): Promise<void> {
  let next = 0;
  await Promise.all(
    workers.map(async (one) => {
      while (next < total) await one(next++ % queries);
    }),
  );
}

const check = await workers[0]!(7);
const got = side === "direct" ? (check as bigint) : ((check as { rows: { v: bigint }[] }).rows[0]!.v);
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
console.log(JSON.stringify({ engine, side, callers, connections, runtime: bun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`, bytesPerQuery: Math.round(perQuery[perQuery.length >> 1]!), windows: perQuery.map(Math.round) }));
