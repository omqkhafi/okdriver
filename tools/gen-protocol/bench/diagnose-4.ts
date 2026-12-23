// `bun tools/gen-protocol/bench/diagnose-4.ts /path/to/node24` prints what explains the rules-4
// results; it decides nothing (ADR 070). Bun: heap objects by type for each core on the MySQL mixed
// stream, with a second subclass loaded as bench.ts has one. Node: the mixed cells with one core in a
// process (bench.ts, 100,000-message windows) and with both (alloc-4.ts, as rules-4 runs them).
// `types` as the second argument runs the Bun part alone.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { small } from "../harness/chunks.ts";

const here = import.meta.dirname;

if (process.argv[2] === "child") {
  const { heapStats } = await import("bun:jsc");
  const { generated, hand, replay } = await import("../harness/mysql-drive.ts");
  const { GeneratedMysqlCore } = await import("../harness/mysql-core.ts");
  // Loaded and never built: what changes the compiler's decisions.
  class Second extends GeneratedMysqlCore {}
  (globalThis as { second?: unknown }).second = Second;
  const make = process.argv[3] === "hand" ? hand : generated;
  const stream = readFileSync(join(here, "../fixtures/mysql-mixed.bin"));
  const session = JSON.parse(readFileSync(join(here, "../fixtures/mysql-mixed.json"), "utf8"));
  const ends: number[] = [];
  let at = 0;
  for (const c of small(stream)) ends.push((at += c.length));
  let outside = 0;
  const allocator = { alloc: (n: number) => ((outside += n), Buffer.allocUnsafe(n)), byteLength: (s: string) => Buffer.byteLength(s) };
  let messages = 0;
  for (let o = 0; o < stream.length; o += 4 + stream.readUIntLE(o, 3)) messages++;
  const build = (n: number) =>
    Array.from({ length: n }, () => {
      const driven = replay(session, () => {}, () => {});
      const core = make(driven.sink, session, allocator);
      driven.attach(core);
      return core;
    });
  const feed = (cores: ReturnType<typeof build>) => {
    for (const core of cores) {
      let o = 0;
      for (const end of ends) {
        core.receive(stream, o, end);
        o = end;
      }
    }
  };
  for (let i = 0; i < 1500; i++) feed(build(1));
  const retained = build(1);
  feed(retained);
  let result = {};
  for (let w = 0; w < 4; w++) {
    const cores = build(Math.ceil(100000 / messages));
    const before = heapStats().objectTypeCounts;
    outside = 0;
    const heap = process.memoryUsage().heapUsed;
    feed(cores);
    const bytes = (process.memoryUsage().heapUsed - heap + outside) / (cores.length * messages);
    const after = heapStats().objectTypeCounts;
    const perCore = Object.fromEntries(["Array", "ArrayIterator", "Object", "Uint8Array"].map((k) => [k, Math.round(((after[k] ?? 0) - (before[k] ?? 0)) / cores.length)]));
    result = { bytesPerMessage: Math.round(bytes * 100) / 100, objectsPerCore: perCore };
  }
  console.log(JSON.stringify({ ...result, retained: retained.length }));
} else {
  const run = (bin: string, args: string[], env: Record<string, string> = {}) => {
    const r = spawnSync("taskset", ["-c", "1", bin, ...args], { encoding: "utf8", env: { ...process.env, ...env } });
    if (r.status !== 0) throw new Error(r.stderr);
    return JSON.parse(r.stdout);
  };
  for (const side of ["hand", "generated"]) console.log("bun types", side, JSON.stringify(run(process.execPath, [import.meta.filename, "child", side], { BUN_JSC_useGC: "false" })));
  if (process.argv[3] !== "types") {
    const node = process.argv[2] ?? "node";
    const flags = ["--expose-gc", "--experimental-transform-types", "--no-warnings", "--max-semi-space-size=1024", "--min-semi-space-size=1024"];
    const median = (v: number[]) => Math.round([...v].sort((a, b) => a - b)[v.length >> 1]! * 1000) / 1000;
    for (const cell of ["mysql-mixed-16k", "mysql-mixed-small", "mariadb-mixed-16k", "mariadb-mixed-small"]) {
      const alone = (side: string) => median(run(node, [...flags, join(here, "bench.ts"), "alloc", cell, side]).windows);
      const both = run(node, [...flags, join(here, "alloc-4.ts"), cell, "generated", "0"]).windows;
      console.log("node", cell, JSON.stringify({ oneCorePerProcess: { hand: alone("hand"), generated: alone("generated") }, bothInOneProcess: { hand: median(both.hand), generated: median(both.other) } }));
    }
  }
}
