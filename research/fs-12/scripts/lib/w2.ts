// W2: UTF-8 bytes to string, K strings per call out of one buffer.
import type { Case, CellDef, Env, Group, Impl } from './types.ts';
import { rng, randInt } from './rng.ts';

export interface W2In { buf: Uint8Array; starts: number[]; ends: number[] }
const td = new TextDecoder('utf-8', { ignoreBOM: true });
const isAscii = (b: Uint8Array, s: number, e: number) => { for (let i = s; i < e; i++) if (b[i]! > 127) return false; return true; };

function loop(inp: W2In, f: (b: Uint8Array, s: number, e: number) => string): string[] {
  const out: string[] = new Array(inp.starts.length);
  for (let i = 0; i < out.length; i++) out[i] = f(inp.buf, inp.starts[i]!, inp.ends[i]!);
  return out;
}
const dec = (b: Uint8Array, s: number, e: number) => td.decode(b.subarray(s, e));
const CH = 4096;
function applyChunks(b: Uint8Array, s: number, e: number): string {
  if (e - s <= CH) return String.fromCharCode.apply(null, b.subarray(s, e) as unknown as number[]);
  let r = '';
  for (let i = s; i < e; i += CH) r += String.fromCharCode.apply(null, b.subarray(i, Math.min(e, i + CH)) as unknown as number[]);
  return r;
}
const scratch: number[] = new Array(CH);
function arrayChunks(b: Uint8Array, s: number, e: number): string {
  let r = '';
  for (let i = s; i < e; i += CH) {
    const n = Math.min(CH, e - i);
    const a = n === CH ? scratch : new Array<number>(n);
    for (let k = 0; k < n; k++) a[k] = b[i + k]!;
    r += String.fromCharCode.apply(null, a);
  }
  return r;
}
function concatChars(b: Uint8Array, s: number, e: number): string {
  let r = '';
  for (let i = s; i < e; i++) r += String.fromCharCode(b[i]!);
  return r;
}
type B = Uint8Array & { utf8Slice?: (s: number, e: number) => string; latin1Slice?: (s: number, e: number) => string };
function bufImpl(latin: boolean) {
  return (env: Env) => {
    if (!env.hasBuffer) return 'Buffer is not available on this runtime';
    return (inp: W2In) => {
      const b = (globalThis as unknown as { Buffer: { from(a: ArrayBufferLike, o: number, l: number): B } }).Buffer.from(inp.buf.buffer, inp.buf.byteOffset, inp.buf.length);
      if (typeof b.utf8Slice !== 'function' || typeof b.latin1Slice !== 'function') throw new Error('utf8Slice missing');
      const out: string[] = new Array(inp.starts.length);
      for (let i = 0; i < out.length; i++) {
        const s = inp.starts[i]!, e = inp.ends[i]!;
        out[i] = latin && isAscii(inp.buf, s, e) ? b.latin1Slice(s, e) : b.utf8Slice(s, e);
      }
      return out;
    };
  };
}
const latin1 = new TextDecoder('latin1');
const guard = (f: (b: Uint8Array, s: number, e: number) => string) => (b: Uint8Array, s: number, e: number) => (isAscii(b, s, e) ? f(b, s, e) : dec(b, s, e));

const impls: Impl<W2In, string[]>[] = [
  { name: 'textdecoder-shared', kind: 'ref', note: 'one TextDecoder, decode(subarray)', make: () => (i) => loop(i, dec) },
  { name: 'textdecoder-new', kind: 'js', note: 'new TextDecoder per string', make: () => (i) => loop(i, (b, s, e) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b.subarray(s, e))) },
  { name: 'ascii-concat', kind: 'js', note: 'ASCII scan then s += fromCharCode, else TextDecoder', make: () => (i) => loop(i, guard(concatChars)) },
  { name: 'ascii-apply', kind: 'js', note: 'ASCII scan then fromCharCode.apply on the view (4096-byte chunks), else TextDecoder', make: () => (i) => loop(i, guard(applyChunks)) },
  { name: 'ascii-array', kind: 'js', note: 'ASCII scan then copy into a plain array and apply, else TextDecoder', make: () => (i) => loop(i, guard(arrayChunks)) },
  { name: 'td-latin1-checked', kind: 'js', note: 'ASCII scan then TextDecoder("latin1"), else TextDecoder utf-8', make: () => (i) => loop(i, guard((b, s, e) => latin1.decode(b.subarray(s, e)))) },
  { name: 'buffer-utf8', kind: 'js', note: 'Buffer.utf8Slice on a Buffer view', make: bufImpl(false) },
  { name: 'buffer-latin1-checked', kind: 'js', note: 'ASCII scan then Buffer.latin1Slice, else utf8Slice', make: bufImpl(true) },
];

const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-';
const ODD = [[0xc3, 0xa9], [0xc3, 0xbc], [0xe6, 0x97, 0xa5], [0xf0, 0x9f, 0x98, 0x80]];
/** K strings of exactly `len` bytes; if na > 0 that share of strings (and about a third of the bytes of each) is multi-byte. */
function gen(k: number, len: number, na: number, seed: number): W2In {
  const r = rng(seed);
  const parts: number[][] = [];
  for (let i = 0; i < k; i++) {
    const bytes: number[] = [];
    const odd = r() < na;
    while (bytes.length < len) {
      if (odd && r() < 0.33) { const o = ODD[Math.floor(r() * ODD.length)]!; if (bytes.length + o.length <= len) { bytes.push(...o); continue; } }
      bytes.push(ALNUM.charCodeAt(Math.floor(r() * ALNUM.length)));
    }
    parts.push(bytes);
  }
  const buf = new Uint8Array(k * len + 64);
  const starts: number[] = [], ends: number[] = [];
  let p = 16;
  for (const b of parts) { starts.push(p); buf.set(b, p); p += b.length; ends.push(p); p += 0; }
  return { buf: buf.subarray(0, p), starts, ends };
}
function cell(id: string, k: number, len: number, na: number, desc: string): CellDef<W2In> {
  return { id, input: gen(k, len, na, len * 7 + k), ops: k, opsUnit: 'string', desc };
}
function cases(): Case<W2In>[] {
  const cs: Case<W2In>[] = [];
  for (const len of [0, 1, 3, 4, 15, 16, 17, 31, 32, 33, 63, 64, 65, 255, 4095, 4096, 4097, 8193]) cs.push({ name: 'ascii-' + len, input: gen(5, len, 0, len + 1) });
  for (const len of [2, 7, 16, 100, 5000]) cs.push({ name: 'mixed-' + len, input: gen(20, len, 0.7, len + 2) });
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x62]);
  cs.push({ name: 'bom-first', input: { buf: bom, starts: [0, 3], ends: [5, 5] } });
  cs.push({ name: 'invalid-utf8', input: { buf: new Uint8Array([0x61, 0xff, 0xc3, 0x28, 0xe2, 0x82, 0xf0, 0x9f, 0x98, 0x62]), starts: [0, 2, 4, 6], ends: [10, 4, 6, 9] } });
  cs.push({ name: 'nul-and-del', input: { buf: new Uint8Array([0, 0x7f, 0x61, 0, 0x7f]), starts: [0, 2], ends: [5, 4] } });
  return cs;
}
const mk = (id: string, k: number, len: number, na: number, d: string) => cell(id, k, len, na, d);
export const w2: Group<W2In, string[]> = {
  workload: 'W2',
  id: 'W2',
  impls,
  cases,
  cells: () => [
    mk('W2-s4', 1024, 4, 0, '1024 strings of 4 bytes, ASCII'),
    mk('W2-s8', 1024, 8, 0, '1024 strings of 8 bytes, ASCII'),
    mk('W2-s16', 1024, 16, 0, '1024 strings of 16 bytes, ASCII'),
    mk('W2-s32', 1024, 32, 0, '1024 strings of 32 bytes, ASCII'),
    mk('W2-s16-na', 1024, 16, 0.3, '1024 strings of 16 bytes, 30 percent contain multi-byte characters'),
    mk('W2-l1k', 16, 1024, 0, '16 strings of 1 KiB, ASCII'),
    mk('W2-l4k', 16, 4096, 0, '16 strings of 4 KiB, ASCII'),
    mk('W2-l16k', 8, 16384, 0, '8 strings of 16 KiB, ASCII'),
    mk('W2-l64k', 8, 65536, 0, '8 strings of 64 KiB, ASCII'),
    mk('W2-l16k-na', 8, 16384, 0.5, '8 strings of 16 KiB, half contain multi-byte characters'),
  ],
  sink(o) { const a = o as string[]; return a.length + a[a.length - 1]!.length + (a[0]!.length ? a[0]!.charCodeAt(0) : 0); },
};
