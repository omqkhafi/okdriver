// One process of rules-4.json: `alloc-4.ts <cell> <generated|hand2|planted> <0|1: which side starts>`.
// The hand-written core and one other side alternate, segment by segment. Only `receive` is measured.
import { readFileSync } from "node:fs";
import { codecs } from "../../../src/engines/postgres/codecs.ts";
import { PostgresCore } from "../../../src/engines/postgres/core.ts";
import { seal } from "../../../src/platform/credentials.ts";
import type { ByteAllocator, RowMode, WireSink } from "../../../src/platform/contracts/index.ts";
import { fixed, small } from "../harness/chunks.ts";
import { generated as mysqlGenerated, hand as mysqlHand, replay, type Make as MysqlMake, type Session } from "../harness/mysql-drive.ts";
import { GeneratedPostgresCore } from "../harness/postgres-core.ts";
import rules from "./rules-4.json" with { type: "json" };

const [cell, other, start] = process.argv.slice(2) as [string, "generated" | "hand2" | "planted", string];
const parts = cell.split("-");
const chunking = parts.pop() as "16k" | "small";
const name = parts.join("-");
const family = parts.length === 2;
const read = (ext: string) => readFileSync(new URL(`../fixtures/${name}.${ext}`, import.meta.url));
const stream = read("bin");
const recording = JSON.parse(read("json").toString()) as { modes?: RowMode[] } & Session;
const modes = recording.modes ?? [];
const ends: number[] = [];
let at = 0;
for (const c of chunking === "16k" ? fixed(stream, 16384) : small(stream)) ends.push((at += c.length));
/** For each chunk, the messages that are complete when it has arrived. */
const completed: number[] = ends.map(() => 0);
let messages = 0;
let chunk = 0;
for (let o = 0; o < stream.length; ) {
  o += family ? 4 + stream.readUIntLE(o, 3) : 1 + stream.readInt32BE(o + 1);
  while (ends[chunk]! < o) chunk++;
  completed[chunk]!++;
  messages++;
}

let outside = 0;
let counting = false;
const node = !("Bun" in globalThis);
// On Node the bytes come out of one buffer made once, reused by each segment: a new backing store for
// every few messages reaches V8's external-memory limit inside a segment and starts a collection. The
// object made on the heap is the same view as `allocUnsafe` makes from its pool.
const slab = node ? Buffer.allocUnsafeSlow(512 * 1024 * 1024) : undefined;
let used = 0;
const allocator: ByteAllocator = {
  alloc: (n) => {
    if (counting) outside += n;
    if (slab === undefined) return Buffer.allocUnsafe(n);
    if (used + n > slab.length) throw new Error("the segment asked for more bytes than the buffer holds");
    return slab.subarray(used, (used += n));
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
function postgres(core: Core & { query(sql: string, params: readonly never[], mode: RowMode): unknown }): Core {
  for (const mode of modes) core.query("", [], mode);
  return core;
}
function mysql(of: MysqlMake): Core {
  const driven = replay(recording, () => void events++, () => {});
  const core = of(driven.sink, recording, allocator);
  driven.attach(core);
  return core;
}
const hand = family ? () => mysql(mysqlHand) : () => postgres(new PostgresCore(sink, allocator, seal({ user: "u" }), codecs));
const generated = family ? () => mysql(mysqlGenerated) : () => postgres(new GeneratedPostgresCore(sink, allocator, seal({ user: "u" }), codecs));
const make = { hand, other: other === "generated" ? generated : hand };

/** The control: one array, kept until the next, after every 64th message. */
const kept: unknown[] = [null];
let owed = 0;
function feed(cores: Core[], plant: boolean): void {
  for (const core of cores) {
    let o = 0;
    for (let i = 0; i < ends.length; i++) {
      const end = ends[i]!;
      core.receive(stream, o, end);
      o = end;
      if (!plant) continue;
      for (owed += completed[i]!; owed >= 64; owed -= 64) kept[0] = new Array(11);
    }
  }
}

const { warmupMessagesPerSegment, messagesPerWindow, pairsPerProcess } = rules.allocation;
const v8 = await import("node:v8");
// JIT output is not what a message costs.
const heap = (): number => (node ? v8.getHeapSpaceStatistics().reduce((sum, s) => sum + (/code|trusted|read_only/.test(s.space_name) ? 0 : s.space_used_size), 0) : process.memoryUsage().heapUsed);
const build = (of: () => Core, count: number): Core[] => Array.from({ length: Math.ceil(count / messages) }, of);

const retained = [make.hand(), make.other()];
feed(retained, false);
const windows = { hand: [] as number[], other: [] as number[] };
for (let pair = 0; pair < pairsPerProcess; pair++) {
  const order = (pair + Number(start)) % 2 === 1 ? (["other", "hand"] as const) : (["hand", "other"] as const);
  for (const side of order) {
    const plant = side === "other" && other === "planted";
    const warm = build(make[side], warmupMessagesPerSegment);
    const cores = build(make[side], messagesPerWindow);
    used = 0;
    (globalThis as { gc?: () => void }).gc?.();
    feed(warm, plant);
    const collections = node ? new v8.GCProfiler() : undefined;
    collections?.start();
    counting = true;
    outside = 0;
    const before = heap();
    feed(cores, plant);
    const after = heap();
    counting = false;
    if ((collections?.stop()?.statistics.length ?? 0) > 0) throw new Error("a collection inside an allocation window");
    windows[side].push((after - before + outside) / (cores.length * messages));
  }
}
// Read after the windows, so that the two cores are reachable through all of them.
console.log(JSON.stringify({ messages, windows, retained: retained.length, events: events > 0 }));
