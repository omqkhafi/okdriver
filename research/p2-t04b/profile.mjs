// Where the service path allocates: Node's sampling heap profiler, self bytes per query by function.
// node --experimental-transform-types research/p2-t04b/profile.mjs direct|full
import { Session } from "node:inspector/promises";
import { connect } from "@tursodatabase/database";
const { createPool, tursoEngine } = await import("../../src/entry/turso/index.ts");

const side = process.argv[2];
const open = () => connect(":memory:");
let one;
if (side === "direct") {
  const core = tursoEngine(open).newCore({ user: "", password: () => undefined });
  const signal = new AbortController().signal;
  await core.open(signal);
  const statement = { sql: "SELECT 1 AS a", params: [] };
  one = () => core.query(statement, signal);
} else {
  const pool = createPool({ connect: open });
  one = () => pool.query("SELECT 1 AS a");
}
const N = 200_000;
for (let i = 0; i < 20_000; i++) await one();
const session = new Session();
session.connect();
await session.post("HeapProfiler.startSampling", { samplingInterval: 512, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
for (let i = 0; i < N; i++) await one();
const { profile } = await session.post("HeapProfiler.stopSampling");
const self = new Map();
(function walk(n) {
  const f = n.callFrame;
  const key = `${f.functionName || "(anonymous)"} ${f.url.split("/").slice(-2).join("/")}:${f.lineNumber + 1}`;
  self.set(key, (self.get(key) ?? 0) + n.selfSize);
  n.children.forEach(walk);
})(profile.head);
for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 18)) console.log(Math.round(v / N), "B", k);
console.log("total", Math.round([...self.values()].reduce((a, b) => a + b, 0) / N));
