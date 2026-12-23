// One process of the benchmark: `bench.ts time <cell>` or `bench.ts alloc <cell> <hand|generated>`.
// Cores are built outside the measured part; only `receive` is measured.
import { codecs } from "../../../src/engines/postgres/codecs.ts";
import { PostgresCore } from "../../../src/engines/postgres/core.ts";
import { seal } from "../../../src/platform/credentials.ts";
import type { ByteAllocator, RowMode, WireSink } from "../../../src/platform/contracts/index.ts";
import { fixed, recorded, small } from "../harness/chunks.ts";
import { GeneratedPostgresCore } from "../harness/postgres-core.ts";
import rules from "./rules.json" with { type: "json" };

const [what, cell, side] = process.argv.slice(2) as [string, string, string?];
const [name, chunking] = cell.split("-") as ["data" | "mixed", "16k" | "small"];
const { stream, modes } = recorded(name);
const ends: number[] = [];
let at = 0;
for (const c of chunking === "16k" ? fixed(stream, 16384) : small(stream)) ends.push((at += c.length));
let messages = 0;
for (let o = 0; o < stream.length; o += 1 + stream.readInt32BE(o + 1)) messages++;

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
const make: { [side: string]: () => Core } = {
  hand: () => {
    const core = new PostgresCore(sink, allocator, seal({ user: "u" }), codecs);
    for (const mode of modes) core.query("", [], mode as RowMode);
    return core;
  },
  generated: () => {
    const core = new GeneratedPostgresCore(sink, allocator, codecs);
    for (const mode of modes) core.expect(mode as RowMode);
    return core;
  },
};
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
  let n = 1;
  while (timed("hand", n) < segmentMs) n *= 2;
  for (let i = 0; i < warmupSegments; i++) timed(i % 2 ? "generated" : "hand", n);
  const ratios: number[] = [];
  const aa: number[] = [];
  const nsPerMessage: { hand: number[]; generated: number[] } = { hand: [], generated: [] };
  for (let i = 0; i < pairsPerProcess; i++) {
    const order = i % 2 ? ["generated", "hand"] : ["hand", "generated"];
    const t: { [side: string]: number } = {};
    for (const of of order) t[of] = timed(of, n);
    ratios.push(t.generated! / t.hand!);
    nsPerMessage.hand.push((t.hand! * 1e6) / (n * messages));
    nsPerMessage.generated.push((t.generated! * 1e6) / (n * messages));
    const a = timed("hand", n);
    const b = timed("hand", n);
    aa.push(i % 2 ? a / b : b / a);
  }
  console.log(JSON.stringify({ ratios, aa, nsPerMessage, events: events > 0 }));
} else {
  const n = Math.ceil(40000 / messages);
  for (let i = 0; i < 150; i++) feed(build(side!, Math.ceil(4000 / messages)));
  const windows: number[] = [];
  for (let w = 0; w < 5; w++) {
    const cores = build(side!, n);
    (globalThis as { gc?: () => void }).gc?.();
    counting = true;
    outside = 0;
    const before = process.memoryUsage();
    feed(cores);
    const after = process.memoryUsage();
    counting = false;
    // Bun's heapUsed leaves out buffer storage, which the allocator counts; Node's arrayBuffers has it.
    const buffers = "Bun" in globalThis ? outside : after.arrayBuffers - before.arrayBuffers;
    windows.push((after.heapUsed - before.heapUsed + buffers) / (n * messages));
  }
  console.log(JSON.stringify({ messages, windows }));
}
