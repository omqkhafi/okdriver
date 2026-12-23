// One process of rules-5.json: `alloc-5.ts <cell> <hand|generated|planted>`. It loads one reader, never
// both. Only `receive` is measured. Counting and feeding are those of alloc-4.ts.
import { readFileSync } from "node:fs";
import { codecs } from "../../../src/engines/postgres/codecs.ts";
import { seal } from "../../../src/platform/credentials.ts";
import type { ByteAllocator, RowMode, WireSink } from "../../../src/platform/contracts/index.ts";
import { fixed, small } from "../harness/chunks.ts";
import { replay, type Receiver, type Session } from "../harness/mysql-replay.ts";
import rules from "./rules-5.json" with { type: "json" };

const [cell, side] = process.argv.slice(2) as [string, "hand" | "generated" | "planted"];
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
// On Node the bytes come out of one buffer made once, as in alloc-4.ts.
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

/** The one core this process has. */
const generated = side === "generated";
let make: () => Receiver | { receive: Receiver["receive"] };
if (family) {
  const Core = generated ? (await import("../harness/mysql-core.ts")).GeneratedMysqlCore : (await import("../../../src/engines/mysql-family/core.ts")).MysqlFamilyCore;
  const database = recording.database === null ? {} : { database: recording.database };
  make = () => {
    const driven = replay(recording, () => void events++, () => {});
    const core = new Core(driven.sink, allocator, seal({ user: "okd", ...database }), { collation: recording.collation });
    driven.attach(core);
    return core;
  };
} else {
  const Core = generated ? (await import("../harness/postgres-core.ts")).GeneratedPostgresCore : (await import("../../../src/engines/postgres/core.ts")).PostgresCore;
  make = () => {
    const core = new Core(sink, allocator, seal({ user: "u" }), codecs);
    for (const mode of modes) core.query("", [], mode);
    return core;
  };
}
type Core = ReturnType<typeof make>;

/** The control: one array, kept until the next, after every 64th message. */
const plant = side === "planted";
const kept: unknown[] = [null];
let owed = 0;
function feed(cores: Core[]): void {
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

const { warmupMessagesPerSegment, messagesPerWindow, windowsPerProcess } = rules.allocation;
const v8 = await import("node:v8");
// JIT output is not what a message costs.
const heap = (): number => (node ? v8.getHeapSpaceStatistics().reduce((sum, s) => sum + (/code|trusted|read_only/.test(s.space_name) ? 0 : s.space_used_size), 0) : process.memoryUsage().heapUsed);
const build = (count: number): Core[] => Array.from({ length: Math.ceil(count / messages) }, make);

const retained = make();
feed([retained]);
const windows: number[] = [];
for (let w = 0; w < windowsPerProcess; w++) {
  const warm = build(warmupMessagesPerSegment);
  const cores = build(messagesPerWindow);
  used = 0;
  (globalThis as { gc?: () => void }).gc?.();
  feed(warm);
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
// Read after the windows, so that the first core is reachable through all of them.
console.log(JSON.stringify({ messages, windows, retained: retained !== undefined, events: events > 0 }));
