// The measuring loop, shared by every runtime. A process (or worker) hosts exactly one core, so the call sites it runs are monomorphic.
import { CountingSink } from './sinks.ts';
import type { CoreCtor, CoreLike } from './events.ts';
import { buildCells, type Cell } from './streams.ts';

export interface Memory {
  /** collect garbage and return a baseline */
  settle(): void;
  /** bytes of live and not yet collected heap */
  used(): number;
  /** objects on the heap, when the runtime says */
  objects?(): number;
  /** number of collections since the last call; the allocation pass is void if it is not 0 */
  collections(): number;
}
export interface SampleResult { cell: string; ns: number; passes: number; messages: number }
export interface VerifyResult { cell: string; messages: number; events: number; sum: number }
export interface AllocResult { cell: string; bytesPerMessage: number; objectsPerMessage: number | null; passes: number; messages: number; bytesSpread: number }

/** Counts of the allocating calls the cores make, per message: the same on every runtime because it counts API calls, not heap bytes. */
export interface ApiCounts { cell: string; messages: number; subarray: number; dataView: number; uint8Array: number; decode: number }

/** FNV-1a over the chunks in order (so the chunking is part of it): the same value on every runtime means the same bytes were fed. */
const fnvChunks = (chunks: Uint8Array[]): string => {
  let h = 2166136261;
  for (const c of chunks) { for (let i = 0; i < c.length; i++) h = Math.imul(h ^ c[i]!, 16777619) >>> 0; h = Math.imul(h ^ 255, 16777619) >>> 0; }
  return h.toString(16);
};

export const createBench = (Core: CoreCtor, mem: Memory | null) => {
  const cells: Cell[] = buildCells().cells;
  const byId = new Map(cells.map((c) => [c.id, c]));
  const state = new Map<string, { core: CoreLike; sink: CountingSink }>();
  const cellOf = (id: string): Cell => { const c = byId.get(id); if (!c) throw new Error(`no cell ${id}`); return c; };
  const stateOf = (id: string): { core: CoreLike; sink: CountingSink } => {
    let s = state.get(id);
    if (!s) { const sink = new CountingSink(); s = { core: new Core(sink), sink }; state.set(id, s); }
    return s;
  };
  const pass = (core: CoreLike, chunks: Uint8Array[]): void => { for (let i = 0; i < chunks.length; i++) core.push(chunks[i]!); };
  return {
    cells: cells.map((c) => ({ id: c.id, stream: c.stream, chunking: c.chunking, chunks: c.chunks.length, messages: c.messages, bytes: c.bytes, fnv: fnvChunks(c.chunks) })),
    /** the number every core has to agree on: one pass of the cell through a fresh core */
    verify(id: string): VerifyResult {
      const c = cellOf(id);
      const sink = new CountingSink();
      pass(new Core(sink), c.chunks);
      return { cell: id, messages: c.messages, events: sink.events, sum: sink.sum };
    },
    sample(id: string, minMs: number): SampleResult {
      const c = cellOf(id);
      const { core } = stateOf(id);
      let passes = 0;
      const t0 = performance.now();
      let t = t0;
      do { pass(core, c.chunks); passes++; t = performance.now(); } while (t - t0 < minMs);
      return { cell: id, ns: ((t - t0) * 1e6) / (passes * c.messages), passes, messages: c.messages };
    },
    /** one pass of a fresh core with the allocating globals wrapped; per-message counts. Patches globals, so it runs last in a process. */
    apiCounts(id: string): ApiCounts {
      const c = cellOf(id);
      const g = globalThis as unknown as Record<string, any>;
      const counts = { subarray: 0, dataView: 0, uint8Array: 0, decode: 0 };
      const proto = Object.getPrototypeOf(Uint8Array.prototype) as { subarray: (...a: unknown[]) => unknown };
      const origSub = proto.subarray, origDec = TextDecoder.prototype.decode, OrigDV = g.DataView, OrigU8 = g.Uint8Array;
      proto.subarray = function (this: unknown, ...a: unknown[]) { counts.subarray++; return origSub.apply(this, a); };
      TextDecoder.prototype.decode = function (this: TextDecoder, ...a: [any]) { counts.decode++; return origDec.apply(this, a); };
      g.DataView = class extends OrigDV { constructor(...a: unknown[]) { super(...(a as [ArrayBuffer])); counts.dataView++; } };
      g.Uint8Array = class extends OrigU8 { constructor(...a: unknown[]) { super(...(a as [number])); counts.uint8Array++; } };
      try {
        const sink = new CountingSink();
        const core = new Core(sink);
        pass(core, c.chunks);
      } finally { proto.subarray = origSub; TextDecoder.prototype.decode = origDec; g.DataView = OrigDV; g.Uint8Array = OrigU8; }
      const n = c.messages;
      return { cell: id, messages: n, subarray: counts.subarray / n, dataView: counts.dataView / n, uint8Array: counts.uint8Array / n, decode: counts.decode / n };
    },
    alloc(id: string, repeats: number): AllocResult | null {
      if (!mem) return null;
      const c = cellOf(id);
      const sink = new CountingSink();
      const core = new Core(sink);
      for (let i = 0; i < 60; i++) pass(core, c.chunks); // reach steady state before counting
      const bytes: number[] = [], objs: number[] = [];
      for (let r = 0; r < repeats; r++) {
        mem.settle();
        mem.collections();
        const u0 = mem.used(), o0 = mem.objects?.() ?? 0;
        pass(core, c.chunks);
        const u1 = mem.used(), o1 = mem.objects?.() ?? 0;
        if (mem.collections() !== 0) { bytes.push(NaN); continue; } // a collection ran inside the window: void
        bytes.push((u1 - u0) / c.messages);
        objs.push((o1 - o0) / c.messages);
      }
      const good = bytes.filter((x) => !Number.isNaN(x)).sort((a, b) => a - b);
      if (good.length === 0) return null;
      const med = good[Math.floor(good.length / 2)]!;
      const od = objs.sort((a, b) => a - b);
      return { cell: id, bytesPerMessage: med, objectsPerMessage: mem.objects ? od[Math.floor(od.length / 2)]! : null, passes: good.length, messages: c.messages, bytesSpread: good.length > 1 ? (good[good.length - 1]! - good[0]!) / (med || 1) : 0 };
    },
  };
};
export type Bench = ReturnType<typeof createBench>;
