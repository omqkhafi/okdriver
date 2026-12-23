// Timing, report only (PS-STD-01): the direct client (side A) against pool.query (side B), back to back in
// long segments, the order alternating per pair (ABBA). `aa` runs the direct client on both sides.
// One process per (scenario, round). Run by time.ts.
import { createPool } from "../../../src/entry/postgres/index.ts";
import { DirectPg } from "./direct-pg.ts";

const [mode = "ab", callersArg = "1", connectionsArg = "1", queriesArg = "50000", pairsArg = "6", round = "0"] = process.argv.slice(2);
const callers = Number(callersArg);
const connections = Number(connectionsArg);
const queries = Number(queriesArg);
const [address = "", user = "", database = ""] = (process.env.OKDRIVER_PG ?? "127.0.0.1:55440/postgres/okd").split("/");
const [host = "127.0.0.1", port = "55440"] = address.split(":");
const values = Array.from({ length: queries }, (_, i) => 2n ** 53n + BigInt(i));
const params = values.map((v) => Object.freeze([v]));

interface Side {
  one(worker: number, i: number): Promise<unknown>;
  close(): void | Promise<void>;
}

async function open(kind: "direct" | "full"): Promise<Side> {
  if (kind === "full") {
    const pool = createPool({ endpoint: { host, port: Number(port) }, credentials: { user, database }, max: connections });
    return { one: (_, i) => pool.query("SELECT $1::int8", params[i]!), close: () => pool.close() };
  }
  const all = await Promise.all(Array.from({ length: connections }, () => DirectPg.connect(host, Number(port), user, database)));
  const close = (): void => all.forEach((c) => c.close());
  if (callers <= connections) return { one: (w, i) => all[w]!.query(values[i]!), close };
  const free = [...all];
  const waiting: ((c: DirectPg) => void)[] = [];
  return {
    async one(_, i) {
      const c = free.pop() ?? (await new Promise<DirectPg>((resolve) => waiting.push(resolve)));
      const value = await c.query(values[i]!);
      const next = waiting.shift();
      if (next === undefined) free.push(c);
      else next(c);
      return value;
    },
    close,
  };
}

async function drive(side: Side, total: number): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: callers }, async (_, w) => {
      while (next < total) await side.one(w, next++);
    }),
  );
}

const collect = (): void => {
  const g = globalThis as { Bun?: { gc(force: boolean): void }; gc?: () => void };
  if (g.Bun !== undefined) g.Bun.gc(true);
  else g.gc?.();
};

async function segment(kind: "direct" | "full"): Promise<{ wall: number; cpu: number }> {
  const side = await open(kind);
  await drive(side, Math.min(queries, 5000));
  collect();
  const cpu = process.cpuUsage();
  const wall = performance.now();
  await drive(side, queries);
  const took = performance.now() - wall;
  const used = process.cpuUsage(cpu);
  await side.close();
  return { wall: (took * 1000) / queries, cpu: (used.user + used.system) / queries };
}

const a = "direct";
const b = mode === "aa" ? "direct" : "full";
// Discarded: both sides reach the optimising tier first.
await segment(a);
await segment(b);
const pairs: { a: { wall: number; cpu: number }; b: { wall: number; cpu: number } }[] = [];
for (let k = 0; k < Number(pairsArg); k++) {
  const aFirst = (k + Number(round)) % 2 === 0;
  const x = await segment(aFirst ? a : b);
  const y = await segment(aFirst ? b : a);
  pairs.push(aFirst ? { a: x, b: y } : { a: y, b: x });
}
console.log(JSON.stringify({ mode, callers, connections, round: Number(round), pairs }));
