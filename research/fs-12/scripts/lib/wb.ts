// B: the boundary of the WASM kernel on its own, with no decoding in it.
import type { Case, CellDef, Group, Impl } from './types.ts';
import { lastOf } from './types.ts';
import { instantiate } from './kernel.ts';
import { rng } from './rng.ts';

export interface CallIn { calls: number }
// The smallest call that cannot be inlined away: one i32 in, one i32 out, rotating over eight distinct targets on both sides.
const jsTargets: ((x: number) => number)[] = [(x) => x + 0, (x) => x + 1, (x) => x + 2, (x) => x + 3, (x) => x + 4, (x) => x + 5, (x) => x + 6, (x) => x + 7];
const callImpls: Impl<CallIn, number>[] = [
  { name: 'js-id', kind: 'ref', note: 'eight distinct JS functions x => x + k, called round robin through an array', make: () => (i) => { let acc = 0; for (let k = 0; k < i.calls; k++) acc = jsTargets[k & 7]!(acc); return acc; } },
  { name: 'wasm-id', kind: 'report', note: 'eight distinct kernel exports idK(x) = x + K, called round robin: JS to WASM and back', make: (env) => { if (!env.wasm) return 'no WebAssembly module on this runtime'; const ex = instantiate(env.wasm); const t = [ex.id0, ex.id1, ex.id2, ex.id3, ex.id4, ex.id5, ex.id6, ex.id7]; return (i) => { let acc = 0; for (let k = 0; k < i.calls; k++) acc = t[k & 7]!(acc); return acc; }; } },
];
export interface CopyIn { src: Uint8Array }
function copyImpls(): Impl<CopyIn, Uint8Array>[] {
  const mk = (name: string, note: string, f: (m: ReturnType<typeof setup>) => (i: CopyIn) => Uint8Array): Impl<CopyIn, Uint8Array> => ({
    name, kind: 'report', note, make: (env) => { if (!env.wasm) return 'no WebAssembly module on this runtime'; return f(setup(env.wasm)); },
  });
  return [
    { name: 'js-slice', kind: 'ref', note: 'src.slice(): a copy inside JS, the cost to beat', make: () => (i) => i.src.slice() },
    mk('wasm-in', 'memory.set(src) into linear memory, result read as a view (no copy out)', (m) => (i) => { m.fit(i.src.length); m.u8().set(i.src, m.a); return m.u8().subarray(m.a, m.a + i.src.length); }),
    mk('wasm-in-out', 'copy in with set, copy out with slice: the round trip a decoder pays at the edges', (m) => (i) => { m.fit(i.src.length); m.u8().set(i.src, m.a); return m.u8().slice(m.a, m.a + i.src.length); }),
    mk('wasm-kcopy', 'src already in linear memory: kernel copy(dst, src, n) then a view of dst (no copy in or out)', (m) => { let seen: Uint8Array | null = null; return (i) => { m.fit(i.src.length); if (seen !== i.src) { m.u8().set(i.src, m.a); seen = i.src; } m.ex.copy(m.b, m.a, i.src.length); return m.u8().subarray(m.b, m.b + i.src.length); }; }),
  ];
}
function setup(mod: WebAssembly.Module) {
  const ex = instantiate(mod);
  const base = ((ex.__heap_base.value as number) + 15) & ~15;
  let cap = 0;
  let view = new Uint8Array(ex.memory.buffer); // one view, re-made only when memory.grow detached the buffer: a fresh view per call would be charged to the boundary
  const s = {
    ex, a: base, b: base,
    fit(n: number) {
      const need = base + 2 * (n + 16);
      if (need > ex.memory.buffer.byteLength) ex.memory.grow(Math.ceil((need - ex.memory.buffer.byteLength) / 65536));
      if (n > cap) { cap = n; s.b = base + ((n + 15) & ~15); }
    },
    u8: () => { if (view.buffer !== ex.memory.buffer) view = new Uint8Array(ex.memory.buffer); return view; },
  };
  return s;
}
const sink = (o: unknown) => lastOf(o);
const cell = (id: string, n: number): CellDef<CopyIn> => ({ id, input: { src: (() => { const r = rng(n); const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = Math.floor(r() * 256); return b; })() }, ops: 1, opsUnit: 'copy', desc: `copy ${n} bytes` });
export function wbgroups(): Group<never, unknown>[] {
  const gs: Group<unknown, unknown>[] = [
    { workload: 'B', id: 'B-call', impls: callImpls as Impl<unknown, unknown>[], sink, cases: (): Case<unknown>[] => [{ name: 'n3', input: { calls: 3 } }, { name: 'n1000', input: { calls: 1000 } }, { name: 'n0', input: { calls: 0 } }], cells: () => [{ id: 'B-call', input: { calls: 1000 }, ops: 1000, opsUnit: 'call', desc: '1000 calls with one i32 argument and result' }] as CellDef<unknown>[] },
    { workload: 'B', id: 'B-copy', impls: copyImpls() as Impl<unknown, unknown>[], sink,
      cases: (): Case<unknown>[] => [0, 1, 7, 16, 255, 4096, 70000].map((n) => ({ name: 'n' + n, input: cell('x', n).input })),
      cells: () => [cell('B-copy-16', 16), cell('B-copy-256', 256), cell('B-copy-4k', 4096), cell('B-copy-64k', 65536), cell('B-copy-1m', 1 << 20)] as CellDef<unknown>[] },
  ];
  return gs as unknown as Group<never, unknown>[];
}
