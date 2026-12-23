// One process of the benchmark: `bench.ts time <cell> <0|1: which side starts>` or `bench.ts alloc <cell> <hand|generated>`.
// Cores are built outside the measured part; only `receive` is measured. Method: rules-3.json.
import { readFileSync } from "node:fs";
import { codecs } from "../../../src/engines/postgres/codecs.ts";
import { PostgresCore } from "../../../src/engines/postgres/core.ts";
import { seal } from "../../../src/platform/credentials.ts";
import type { ByteAllocator, RowMode, WireSink } from "../../../src/platform/contracts/index.ts";
import { fixed, small } from "../harness/chunks.ts";
import { generated as mysqlGenerated, generatedWith, hand as mysqlHand, replay, type Make as MysqlMake, type Session } from "../harness/mysql-drive.ts";
import { GeneratedMysqlCore } from "../harness/mysql-core.ts";
import { GeneratedPostgresCore } from "../harness/postgres-core.ts";
import rules from "./rules-3.json" with { type: "json" };

const [what, cell, side] = process.argv.slice(2) as [string, string, string?];
const parts = cell.split("-");
const chunking = parts.pop() as "16k" | "small";
const name = parts.join("-");
const family = parts.length === 2;
const read = (ext: string) => readFileSync(new URL(`../fixtures/${name}.${ext}`, import.meta.url));
const stream = read("bin");
const recording = JSON.parse(read("json").toString()) as { modes?: RowMode[] } & Session;
const modes = recording.modes ?? [];
const session = family ? (recording as Session) : undefined;
const ends: number[] = [];
let at = 0;
for (const c of chunking === "16k" ? fixed(stream, 16384) : small(stream)) ends.push((at += c.length));
let messages = 0;
for (let o = 0; o < stream.length; o += family ? 4 + stream.readUIntLE(o, 3) : 1 + stream.readInt32BE(o + 1)) messages++;

let outside = 0;
let counting = false;
const allocator: ByteAllocator = {
  alloc: (n) => {
    if (counting) outside += n;
    return Buffer.allocUnsafe(n);
  },
  byteLength: (s) => Buffer.byteLength(s),
};
let events = 0;
const sink: WireSink = {
  loggedIn: () => void events++,
  result: (r) => void (events += r.rows.length + 1),
  failure: () => void events++,
  reply: () => {},
};

type Core = { receive(b: Buffer, s: number, e: number): void };
const make: { [side: string]: () => Core } = session
  ? {
      // The MySQL family sends the next command when the one before it is answered, so encoding it is inside the measured part.
      hand: () => mysql(mysqlHand),
      generated: () => mysql(mysqlGenerated),
    }
  : {
      hand: () => postgres(new PostgresCore(sink, allocator, seal({ user: "u" }), codecs)),
      generated: () => postgres(new GeneratedPostgresCore(sink, allocator, seal({ user: "u" }), codecs)),
    };
/** The control: an allocation the check has to see. */
const planted: unknown[] = [null];
class PlantedPostgres extends GeneratedPostgresCore {
  protected override itemDataRowColumns(...args: Parameters<InstanceType<typeof GeneratedPostgresCore>["itemDataRowColumns"]>): void {
    planted[0] = [args[1]];
    super.itemDataRowColumns(...args);
  }
}
class PlantedMysql extends GeneratedMysqlCore {
  protected override itemTextRowValues(...args: Parameters<GeneratedMysqlCore["itemTextRowValues"]>): void {
    planted[0] = [args[1]];
    super.itemTextRowValues(...args);
  }
}
make.planted = session
  ? () => mysql(generatedWith(PlantedMysql))
  : () => postgres(new PlantedPostgres(sink, allocator, seal({ user: "u" }), codecs));
function postgres(core: Core & { query(sql: string, params: readonly never[], mode: RowMode): unknown }): Core {
  for (const mode of modes) core.query("", [], mode);
  return core;
}
function mysql(of: MysqlMake): Core {
  const driven = replay(session!, () => void events++, () => {});
  const core = of(driven.sink, session!, allocator);
  driven.attach(core);
  return core;
}
const build = (of: string, n: number): Core[] => Array.from({ length: n }, make[of]!);
function feed(cores: Core[]): void {
  for (const core of cores) {
    let o = 0;
    for (const end of ends) {
      core.receive(stream, o, end);
      o = end;
    }
  }
}
function timed(of: string, n: number): number {
  const cores = build(of, n);
  (globalThis as { gc?: () => void }).gc?.();
  const start = performance.now();
  feed(cores);
  return performance.now() - start;
}

if (what === "time") {
  const { pairsPerProcess, segmentMs, warmupSegments } = rules.timing;
  const flip = Number(side ?? 0);
  let n = 1;
  while (timed("hand", n) < segmentMs / 2) n *= 2;
  n = Math.ceil((n * segmentMs) / timed("hand", n));
  for (let i = 0; i < warmupSegments; i++) timed(i % 2 ? "generated" : "hand", n);
  const ratios: number[] = [];
  const aa: number[] = [];
  const nsPerMessage: { hand: number[]; generated: number[] } = { hand: [], generated: [] };
  for (let i = 0; i < pairsPerProcess; i++) {
    const reversed = (i + flip) % 2 === 1;
    const order = reversed ? ["generated", "hand"] : ["hand", "generated"];
    const t: { [side: string]: number } = {};
    for (const of of order) t[of] = timed(of, n);
    ratios.push(t.generated! / t.hand!);
    nsPerMessage.hand.push((t.hand! * 1e6) / (n * messages));
    nsPerMessage.generated.push((t.generated! * 1e6) / (n * messages));
    const a = timed("hand", n);
    const b = timed("hand", n);
    aa.push(reversed ? a / b : b / a);
  }
  console.log(JSON.stringify({ ratios, aa, nsPerMessage, events: events > 0 }));
} else {
  const { warmupCores, windows: count, messagesPerWindow } = rules.allocation;
  const node = !("Bun" in globalThis);
  const v8 = await import("node:v8");
  // JIT output is not what a message costs.
  const heap = (): number => (node ? v8.getHeapSpaceStatistics().reduce((sum, s) => sum + (/code|trusted|read_only/.test(s.space_name) ? 0 : s.space_used_size), 0) : process.memoryUsage().heapUsed);
  for (let i = 0; i < warmupCores; i++) feed(build(side!, 1));
  // The two variables are for diagnose.ts; a recorded run sets neither.
  const retained = process.env.NO_RETAIN ? [] : build(side!, 1);
  feed(retained);
  const scale = Number(process.env.WINDOW_SCALE ?? 1);
  const windows: number[] = [];
  for (let w = 0; w < count; w++) {
    const cores = build(side!, Math.ceil((messagesPerWindow * scale) / messages));
    (globalThis as { gc?: () => void }).gc?.();
    const collections = node ? new v8.GCProfiler() : undefined;
    collections?.start();
    counting = true;
    outside = 0;
    const before = heap();
    feed(cores);
    const after = heap();
    counting = false;
    if ((collections?.stop()?.statistics.length ?? 0) > 0) throw new Error("a collection inside an allocation window");
    windows.push((after - before + outside) / (cores.length * messages));
  }
  // Read after the windows, so that the core is reachable through all of them.
  console.log(JSON.stringify({ messages, windows, retained: retained.length }));
}
