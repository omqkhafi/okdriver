// W5: buffer handling. Views versus copies, DataView versus manual shifts, concatenation.
import type { Case, CellDef, Env, Group, Impl } from './types.ts';
import { lastOf } from './types.ts';
import { rng, randInt } from './rng.ts';

type Bf = Uint8Array & { readInt32BE(o: number): number; readInt16BE(o: number): number; copy(t: Uint8Array, ts: number, s: number, e: number): number };
type BufCtor = { from(a: ArrayBufferLike, o: number, l: number): Bf; allocUnsafe(n: number): Bf; concat(l: Uint8Array[]): Uint8Array };
const B = () => (globalThis as unknown as { Buffer: BufCtor }).Buffer;
const needBuf = (env: Env) => (env.hasBuffer ? null : 'Buffer is not available on this runtime');

export interface SliceIn { buf: Uint8Array; offs: number[]; len: number }
const slices = (name: string, kind: Impl<SliceIn, Uint8Array[]>['kind'], note: string, mk: (env: Env) => ((i: SliceIn) => Uint8Array[]) | string): Impl<SliceIn, Uint8Array[]> => ({ name, kind, note, make: mk });
const sliceImpls: Impl<SliceIn, Uint8Array[]>[] = [
  slices('subarray', 'ref', 'view: buf.subarray(s, e)', () => (i) => { const o: Uint8Array[] = new Array(i.offs.length); for (let k = 0; k < o.length; k++) o[k] = i.buf.subarray(i.offs[k]!, i.offs[k]! + i.len); return o; }),
  slices('slice', 'js', 'copy: buf.slice(s, e)', () => (i) => { const o: Uint8Array[] = new Array(i.offs.length); for (let k = 0; k < o.length; k++) o[k] = i.buf.slice(i.offs[k]!, i.offs[k]! + i.len); return o; }),
  slices('alloc-set', 'js', 'copy: new Uint8Array(n) then set(view)', () => (i) => { const o: Uint8Array[] = new Array(i.offs.length); for (let k = 0; k < o.length; k++) { const d = new Uint8Array(i.len); d.set(i.buf.subarray(i.offs[k]!, i.offs[k]! + i.len)); o[k] = d; } return o; }),
  slices('buffer-view', 'js', 'view: Buffer.from(arrayBuffer, offset, length)', (env) => needBuf(env) ?? ((i) => { const o: Uint8Array[] = new Array(i.offs.length); for (let k = 0; k < o.length; k++) o[k] = B().from(i.buf.buffer, i.buf.byteOffset + i.offs[k]!, i.len); return o; })),
  slices('buffer-copy', 'js', 'copy: Buffer.allocUnsafe(n) then buf.copy', (env) => needBuf(env) ?? ((i) => { const src = B().from(i.buf.buffer, i.buf.byteOffset, i.buf.length); const o: Uint8Array[] = new Array(i.offs.length); for (let k = 0; k < o.length; k++) { const d = B().allocUnsafe(i.len); src.copy(d, 0, i.offs[k]!, i.offs[k]! + i.len); o[k] = d; } return o; })),
];
function randBuf(n: number, seed: number): Uint8Array { const r = rng(seed); const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = Math.floor(r() * 256); return b; }
function sliceIn(len: number, k: number, seed: number): SliceIn {
  const r = rng(seed);
  const buf = randBuf(1 << 20, seed + 100);
  const offs: number[] = [];
  for (let i = 0; i < k; i++) offs.push(randInt(r, 0, buf.length - len));
  return { buf, offs, len };
}
const sliceCell = (id: string, len: number, desc: string): CellDef<SliceIn> => ({ id, input: sliceIn(len, 64, len), ops: 64, opsUnit: 'slice', desc });

export interface IntIn { buf: Uint8Array; offs: number[] }
function intImpls(bits: 16 | 32): Impl<IntIn, number[]>[] {
  const g = bits === 32 ? 'getInt32' : 'getInt16';
  const rd = bits === 32 ? 'readInt32BE' : 'readInt16BE';
  const shifts = bits === 32
    ? (b: Uint8Array, o: number) => (b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!
    : (b: Uint8Array, o: number) => ((b[o]! << 8) | b[o + 1]!) << 16 >> 16;
  return [
    { name: 'dv-shared', kind: 'ref', note: `one DataView, ${g}(offset)`, make: () => (i) => { const dv = new DataView(i.buf.buffer, i.buf.byteOffset, i.buf.length); const o: number[] = new Array(i.offs.length); for (let k = 0; k < o.length; k++) o[k] = bits === 32 ? dv.getInt32(i.offs[k]!) : dv.getInt16(i.offs[k]!); return o; } },
    { name: 'dv-new', kind: 'js', note: `new DataView(buffer, offset, ${bits / 8}) for every read`, make: () => (i) => { const o: number[] = new Array(i.offs.length); for (let k = 0; k < o.length; k++) { const dv = new DataView(i.buf.buffer, i.buf.byteOffset + i.offs[k]!, bits / 8); o[k] = bits === 32 ? dv.getInt32(0) : dv.getInt16(0); } return o; } },
    { name: 'shifts', kind: 'js', note: 'manual shifts and ors on the bytes', make: () => (i) => { const o: number[] = new Array(i.offs.length); for (let k = 0; k < o.length; k++) o[k] = shifts(i.buf, i.offs[k]!); return o; } },
    { name: 'buffer-readInt', kind: 'js', note: `Buffer.${rd}`, make: (env) => needBuf(env) ?? ((i) => { const b = B().from(i.buf.buffer, i.buf.byteOffset, i.buf.length); const o: number[] = new Array(i.offs.length); for (let k = 0; k < o.length; k++) o[k] = bits === 32 ? b.readInt32BE(i.offs[k]!) : b.readInt16BE(i.offs[k]!); return o; }) },
  ];
}
function intIn(seed: number, k: number): IntIn { const r = rng(seed); const buf = randBuf(65536, seed); const offs: number[] = []; for (let i = 0; i < k; i++) offs.push(randInt(r, 0, buf.length - 4)); return { buf, offs }; }

export interface CatIn { a: Uint8Array; b: Uint8Array; k: number }
const catImpls: Impl<CatIn, Uint8Array[]>[] = [
  { name: 'concat-set', kind: 'ref', note: 'new Uint8Array(a + b) and two set calls', make: () => (i) => { const o: Uint8Array[] = new Array(i.k); for (let k = 0; k < i.k; k++) { const d = new Uint8Array(i.a.length + i.b.length); d.set(i.a, 0); d.set(i.b, i.a.length); o[k] = d; } return o; } },
  { name: 'buffer-concat', kind: 'js', note: 'Buffer.concat([a, b])', make: (env) => needBuf(env) ?? ((i) => { const o: Uint8Array[] = new Array(i.k); for (let k = 0; k < i.k; k++) o[k] = B().concat([i.a, i.b]); return o; }) },
];
const catCell = (id: string, n: number): CellDef<CatIn> => ({ id, input: { a: randBuf(n, n), b: randBuf(n, n + 1), k: 64 }, ops: 64, opsUnit: 'concat', desc: `64 concatenations of two ${n}-byte chunks` });
const sink = (o: unknown) => lastOf(o);

export function w5groups(): Group<never, unknown>[] {
  const gs: Group<unknown, unknown>[] = [
    { workload: 'W5', id: 'W5-slice', impls: sliceImpls as Impl<unknown, unknown>[], sink,
      cases: (): Case<unknown>[] => [{ name: 'len1', input: sliceIn(1, 20, 1) }, { name: 'len16', input: sliceIn(16, 20, 2) }, { name: 'len4097', input: sliceIn(4097, 20, 3) }, { name: 'len0', input: sliceIn(0, 5, 4) }, { name: 'tail', input: { buf: randBuf(100, 5), offs: [0, 90, 99], len: 1 } }],
      cells: () => [sliceCell('W5-slice-16', 16, '64 slices of 16 bytes out of 1 MiB'), sliceCell('W5-slice-256', 256, '64 slices of 256 bytes'), sliceCell('W5-slice-4k', 4096, '64 slices of 4 KiB'), sliceCell('W5-slice-64k', 65536, '64 slices of 64 KiB')] as CellDef<unknown>[] },
    { workload: 'W5', id: 'W5-int32', impls: intImpls(32) as Impl<unknown, unknown>[], sink,
      cases: (): Case<unknown>[] => [{ name: 'random', input: intIn(7, 300) }, { name: 'edges', input: { buf: new Uint8Array([0, 0, 0, 0, 0x7f, 0xff, 0xff, 0xff, 0x80, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 1, 2, 3, 4]), offs: [0, 1, 2, 4, 8, 12, 16, 3] } }],
      cells: () => [{ id: 'W5-int32', input: intIn(51, 2048), ops: 2048, opsUnit: 'read', desc: '2048 big-endian int32 reads at unaligned offsets in a 64 KiB buffer' }] as CellDef<unknown>[] },
    { workload: 'W5', id: 'W5-int16', impls: intImpls(16) as Impl<unknown, unknown>[], sink,
      cases: (): Case<unknown>[] => [{ name: 'random', input: intIn(8, 300) }, { name: 'edges', input: { buf: new Uint8Array([0, 0, 0x7f, 0xff, 0x80, 0, 0xff, 0xff, 1, 2]), offs: [0, 1, 2, 4, 6, 8, 3] } }],
      cells: () => [{ id: 'W5-int16', input: intIn(52, 2048), ops: 2048, opsUnit: 'read', desc: '2048 big-endian int16 reads at unaligned offsets in a 64 KiB buffer' }] as CellDef<unknown>[] },
    { workload: 'W5', id: 'W5-concat', impls: catImpls as Impl<unknown, unknown>[], sink,
      cases: (): Case<unknown>[] => [{ name: 'small', input: { a: randBuf(3, 1), b: randBuf(5, 2), k: 3 } }, { name: 'empty-left', input: { a: new Uint8Array(0), b: randBuf(9, 3), k: 2 } }, { name: 'big', input: { a: randBuf(10000, 4), b: randBuf(333, 5), k: 2 } }],
      cells: () => [catCell('W5-concat-64', 64), catCell('W5-concat-8k', 8192)] as CellDef<unknown>[] },
  ];
  return gs as unknown as Group<never, unknown>[];
}
