// W3: BigInt. int8 text parse to bigint, bigint from 8 big-endian bytes, bigint versus number.
import type { Case, CellDef, Env, Group, Impl } from './types.ts';
import { lastOf } from './types.ts';
import { rng, randInt } from './rng.ts';
import { isThrown } from './eq.ts';

export interface W3Text { buf: Uint8Array; starts: number[]; ends: number[] }
export interface W3Bytes { buf: Uint8Array; n: number }
export interface W3Sum { big: bigint[]; num: number[] }
type In = W3Text | W3Bytes | W3Sum;
const td = new TextDecoder();
const SAFE = 9007199254740991;

const strOf = (b: Uint8Array, s: number, e: number) => String.fromCharCode.apply(null, b.subarray(s, e) as unknown as number[]);
const parseStr = (i: W3Text): bigint[] => { const o: bigint[] = new Array(i.starts.length); for (let k = 0; k < o.length; k++) o[k] = BigInt(strOf(i.buf, i.starts[k]!, i.ends[k]!)); return o; };
const parseNum = (i: W3Text): bigint[] => {
  const o: bigint[] = new Array(i.starts.length);
  const b = i.buf;
  for (let k = 0; k < o.length; k++) {
    let p = i.starts[k]!;
    const e = i.ends[k]!;
    const neg = b[p] === 45;
    if (neg) p++;
    while (p < e - 1 && b[p] === 48) p++;
    if (e - p <= 15) { let v = 0; for (; p < e; p++) v = v * 10 + (b[p]! - 48); o[k] = BigInt(neg ? -v : v); continue; }
    let hi = 0; const mid = e - 9;
    for (; p < mid; p++) hi = hi * 10 + (b[p]! - 48);
    let lo = 0;
    for (; p < e; p++) lo = lo * 10 + (b[p]! - 48);
    const v = BigInt(hi) * 1000000000n + BigInt(lo);
    o[k] = neg ? -v : v;
  }
  return o;
};
const parseHalves = (i: W3Text): bigint[] => {
  const o: bigint[] = new Array(i.starts.length);
  const b = i.buf;
  for (let k = 0; k < o.length; k++) {
    let p = i.starts[k]!;
    const e = i.ends[k]!;
    const neg = b[p] === 45;
    if (neg) p++;
    const mid = Math.max(p, e - 9);
    let hi = 0;
    for (; p < mid; p++) hi = hi * 10 + (b[p]! - 48);
    let lo = 0;
    for (; p < e; p++) lo = lo * 10 + (b[p]! - 48);
    const v = BigInt(hi) * 1000000000n + BigInt(lo);
    o[k] = neg ? -v : v;
  }
  return o;
};
const parseAcc = (i: W3Text): bigint[] => {
  const o: bigint[] = new Array(i.starts.length);
  const b = i.buf;
  for (let k = 0; k < o.length; k++) {
    let p = i.starts[k]!;
    const e = i.ends[k]!;
    const neg = b[p] === 45;
    if (neg) p++;
    let v = 0n;
    for (; p < e; p++) v = v * 10n + BigInt(b[p]! - 48);
    o[k] = neg ? -v : v;
  }
  return o;
};
const parseNumberOnly = (i: W3Text): number[] => {
  const o: number[] = new Array(i.starts.length);
  const b = i.buf;
  for (let k = 0; k < o.length; k++) {
    let p = i.starts[k]!;
    const e = i.ends[k]!;
    const neg = b[p] === 45;
    if (neg) p++;
    let v = 0;
    for (; p < e; p++) v = v * 10 + (b[p]! - 48);
    if (v > SAFE) throw new Error('unsafe');
    o[k] = (neg ? -v : v) + 0; // + 0 turns -0 into 0, the value BigInt("-0") has
  }
  return o;
};
const bytesDv = (i: W3Bytes): bigint[] => { const dv = new DataView(i.buf.buffer, i.buf.byteOffset, i.buf.length); const o: bigint[] = new Array(i.n); for (let k = 0; k < i.n; k++) o[k] = dv.getBigInt64(k * 8); return o; };
const bytesShift = (i: W3Bytes): bigint[] => {
  const b = i.buf; const o: bigint[] = new Array(i.n);
  for (let k = 0; k < i.n; k++) {
    const p = k * 8;
    const hi = (b[p]! << 24) | (b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!;
    const lo = ((b[p + 4]! << 24) | (b[p + 5]! << 16) | (b[p + 6]! << 8) | b[p + 7]!) >>> 0;
    o[k] = (BigInt(hi) << 32n) | BigInt(lo);
  }
  return o;
};
const bytesNumber = (i: W3Bytes): number[] => {
  const b = i.buf; const o: number[] = new Array(i.n);
  for (let k = 0; k < i.n; k++) {
    const p = k * 8;
    const hi = (b[p]! << 24) | (b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!;
    const lo = ((b[p + 4]! << 24) | (b[p + 5]! << 16) | (b[p + 6]! << 8) | b[p + 7]!) >>> 0;
    if (hi >= 2097152 || hi < -2097152) throw new Error('unsafe');
    o[k] = hi * 4294967296 + lo;
  }
  return o;
};
const numberEqual = (ref: unknown, out: unknown): boolean => {
  const r = ref as bigint[];
  const unsafe = r.some((v) => v > BigInt(SAFE) || v < -BigInt(SAFE));
  if (isThrown(out)) return unsafe; // refusing is the right answer exactly when a value is out of the safe range
  if (unsafe) return false;
  const o = out as number[];
  if (o.length !== r.length) return false;
  for (let i = 0; i < r.length; i++) if (!Object.is(o[i], Number(r[i]))) return false;
  return true;
};
const bufOnly = (f: (i: W3Bytes, B: { from(a: ArrayBufferLike, o: number, l: number): { readBigInt64BE(o: number): bigint } }) => bigint[]) => (env: Env) => {
  if (!env.hasBuffer) return 'Buffer is not available on this runtime';
  const B = (globalThis as unknown as { Buffer: { from(a: ArrayBufferLike, o: number, l: number): { readBigInt64BE(o: number): bigint } } }).Buffer;
  return (i: W3Bytes) => f(i, B);
};

const impls: Impl<In, unknown>[] = [
  { name: 'str-BigInt', kind: 'ref', note: 'decode to a string, BigInt(string)', make: () => parseStr as (i: In) => unknown },
  { name: 'num-BigInt', kind: 'js', note: 'up to 15 digits as a number then BigInt(n); longer as two halves', make: () => parseNum as (i: In) => unknown },
  { name: 'halves', kind: 'js', note: 'always two halves of at most 9 digits: BigInt(hi) * 1e9n + BigInt(lo)', make: () => parseHalves as (i: In) => unknown },
  { name: 'acc-bigint', kind: 'js', note: 'v = v * 10n + BigInt(digit), the naive loop', make: () => parseAcc as (i: In) => unknown },
  { name: 'dv-getBigInt64', kind: 'ref', note: 'DataView.getBigInt64(offset)', make: () => bytesDv as (i: In) => unknown },
  { name: 'shift-halves', kind: 'js', note: '(BigInt(hi) << 32n) | BigInt(lo) from manual shifts', make: () => bytesShift as (i: In) => unknown },
  { name: 'buf-readBigInt64BE', kind: 'js', note: 'Buffer.readBigInt64BE', make: bufOnly((i, B) => { const b = B.from(i.buf.buffer, i.buf.byteOffset, i.buf.length); const o: bigint[] = new Array(i.n); for (let k = 0; k < i.n; k++) o[k] = b.readBigInt64BE(k * 8); return o; }) as unknown as Impl<In, unknown>['make'] },
  { name: 'sum-bigint', kind: 'ref', note: 'sum of 1000 bigint values', make: () => ((i: W3Sum) => { let s = 0n; for (let k = 0; k < i.big.length; k++) s += i.big[k]!; return s; }) as (i: In) => unknown },
  { name: 'sum-number', kind: 'js', note: 'sum of the same 1000 values held as numbers', make: () => ((i: W3Sum) => { let s = 0; for (let k = 0; k < i.num.length; k++) s += i.num[k]!; return s; }) as (i: In) => unknown, equalTo: (ref, out) => typeof out === 'number' && BigInt(out) === ref },
];

function genText(k: number, lo: number, hi: number, seed: number): W3Text {
  const r = rng(seed);
  const parts: number[][] = [];
  for (let i = 0; i < k; i++) {
    const nd = randInt(r, lo, hi);
    const d: number[] = [];
    if (r() < 0.2) d.push(45);
    d.push(49 + Math.floor(r() * (nd === 19 ? 8 : 9)));
    for (let j = 1; j < nd; j++) d.push(48 + Math.floor(r() * 10));
    parts.push(d);
  }
  const buf = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  const starts: number[] = [], ends: number[] = [];
  let p = 0;
  for (const d of parts) { starts.push(p); buf.set(d, p); p += d.length; ends.push(p); }
  return { buf, starts, ends };
}
function genBytes(k: number, small: boolean, seed: number): W3Bytes {
  const r = rng(seed);
  const buf = new Uint8Array(k * 8);
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < 8; j++) buf[i * 8 + j] = Math.floor(r() * 256);
    if (small) { const neg = r() < 0.3; for (let j = 0; j < 4; j++) buf[i * 8 + j] = neg ? 255 : 0; buf[i * 8 + 4] = (buf[i * 8 + 4]! & 0x7f) | (neg ? 0x80 : 0); }
  }
  return { buf, n: k };
}
const lit = (ss: string[]): W3Text => {
  const parts = ss.map((s) => new TextEncoder().encode(s));
  const buf = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  const starts: number[] = [], ends: number[] = [];
  let p = 0;
  for (const d of parts) { starts.push(p); buf.set(d, p); p += d.length; ends.push(p); }
  return { buf, starts, ends };
};
function textCases(): Case<In>[] {
  const cs: Case<In>[] = [];
  cs.push({ name: 'text-edges', input: lit(['0', '-0', '7', '-7', '0007', '999999999', '1000000000', '-999999999', '-1000000000', '999999999999999', '1000000000000000', '9007199254740991', '9007199254740992', '9007199254740993', '-9007199254740993', '9223372036854775807', '-9223372036854775808', '1234567890123456789', '0000000000000000000000000001']) });
  cs.push({ name: 'text-safe-only', input: lit(['0', '-0', '5', '-5', '123456789', '-123456789012345', '9007199254740991', '-9007199254740991']) });
  cs.push({ name: 'text-random-s', input: genText(200, 1, 9, 1) });
  cs.push({ name: 'text-random-m', input: genText(200, 10, 15, 2) });
  cs.push({ name: 'text-random-l', input: genText(200, 16, 19, 3) });
  return cs;
}
function bytesCases(): Case<In>[] {
  const eb = new Uint8Array(8 * 8);
  const fill: number[][] = [[0, 0, 0, 0, 0, 0, 0, 0], [255, 255, 255, 255, 255, 255, 255, 255], [0x7f, 255, 255, 255, 255, 255, 255, 255], [0x80, 0, 0, 0, 0, 0, 0, 0], [0, 0x1f, 255, 255, 255, 255, 255, 255], [0, 0x20, 0, 0, 0, 0, 0, 0], [255, 0xe0, 0, 0, 0, 0, 0, 0], [255, 0xdf, 255, 255, 255, 255, 255, 255]];
  fill.forEach((f, i) => eb.set(f, i * 8));
  return [{ name: 'bytes-edges', input: { buf: eb, n: 8 } }, { name: 'bytes-random-s', input: genBytes(200, true, 4) }, { name: 'bytes-random-l', input: genBytes(200, false, 5) }];
}
function sumData(k: number, seed: number): W3Sum {
  const r = rng(seed); const big: bigint[] = [], num: number[] = [];
  for (let i = 0; i < k; i++) { const v = Math.floor((r() - 0.5) * 2 ** 41); num.push(v); big.push(BigInt(v)); }
  return { big, num };
}
const pick = (names: string[]) => impls.filter((i) => names.includes(i.name));
const cell = (id: string, input: In, desc: string): CellDef<In> => ({ id, input, ops: 1000, opsUnit: id === 'W3-sum' ? 'addition' : 'value', desc });
const sink = (o: unknown) => lastOf(o);
export function w3groups(): Group<In, unknown>[] {
  return [
    { workload: 'W3', id: 'W3-parse', impls: pick(['str-BigInt', 'num-BigInt', 'halves', 'acc-bigint']).concat(parseOnly()), cases: textCases, sink,
      cells: () => [cell('W3-parse-s', genText(1000, 1, 9, 21), '1000 int8 texts of 1 to 9 digits'), cell('W3-parse-m', genText(1000, 10, 15, 22), '1000 int8 texts of 10 to 15 digits'), cell('W3-parse-l', genText(1000, 16, 19, 23), '1000 int8 texts of 16 to 19 digits')] },
    { workload: 'W3', id: 'W3-bytes', impls: pick(['dv-getBigInt64', 'shift-halves', 'buf-readBigInt64BE']).concat(bytesOnly()), cases: bytesCases, sink,
      cells: () => [cell('W3-bytes-s', genBytes(1000, true, 24), '1000 big-endian int8 values within 32 bits'), cell('W3-bytes-l', genBytes(1000, false, 25), '1000 big-endian int8 values over the full 64-bit range')] },
    { workload: 'W3', id: 'W3-sum', impls: pick(['sum-bigint', 'sum-number']), cases: () => [{ name: 'sum-random', input: sumData(100, 6) }, { name: 'sum-empty', input: { big: [], num: [] } }], sink,
      cells: () => [cell('W3-sum', sumData(1000, 77), 'sum of 1000 values held as bigint against held as number')] },
  ];
}
function numberOnly(f: (i: In) => unknown): Impl<In, unknown> {
  return { name: 'number-only', kind: 'report', note: 'parse or read into a number and refuse above 2^53-1: the number side of "bigint versus number"', make: () => f, equalTo: numberEqual };
}
function parseOnly(): Impl<In, unknown>[] { return [numberOnly((i) => parseNumberOnly(i as W3Text))]; }
function bytesOnly(): Impl<In, unknown>[] { return [numberOnly((i) => bytesNumber(i as W3Bytes))]; }
export { td };
