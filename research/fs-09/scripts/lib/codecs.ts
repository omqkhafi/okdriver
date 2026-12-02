// Value codecs: one function per (type, wire format) used by the interpreter and called as helpers from generated code, and for the simple
// ones an inline snippet that the generator pastes into the decoder source. The two are written separately on purpose: the gate compares them.
// Decoded values: int2/int4 number; int8b bigint; int8n number (RangeError-like 'range' outside +-(2^53-1)); float8 number; numeric string (the server's text);
// bool boolean; text string; timestamptz Date at millisecond precision (floor of the instant); date Date at UTC midnight; uuid lowercase string;
// bytea fresh Uint8Array; jsonb JSON.parse of the document. NULL is null.
import type { Fmt, TypeName } from './plan.ts';

export class DecodeError extends Error { code: string; constructor(code: string) { super(code); this.code = code; this.name = 'DecodeError'; } }
export function fail(code: string): never { throw new DecodeError(code); }
export const MAX_SAFE = 9007199254740991;

export const td = new TextDecoder('utf-8', { ignoreBOM: true });
// Copied from research/fs-12/scripts/lib/text.ts (strFrom, strAscii): ASCII strings up to 64 bytes through fromCharCode.apply, the rest through TextDecoder.
export function strFrom(buf: Uint8Array, s: number, e: number): string {
  const n = e - s;
  if (n === 0) return '';
  if (n <= 64) {
    let i = s;
    while (i < e && buf[i]! < 128) i++;
    if (i === e) return String.fromCharCode.apply(null, buf.subarray(s, e) as unknown as number[]);
  }
  return td.decode(buf.subarray(s, e));
}
export function strAscii(buf: Uint8Array, s: number, e: number): string {
  const n = e - s;
  if (n === 0) return '';
  if (n <= 64) return String.fromCharCode.apply(null, buf.subarray(s, e) as unknown as number[]);
  return td.decode(buf.subarray(s, e));
}

const HEX: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const NIB = new Int8Array(256).fill(-1);
for (let i = 0; i < 10; i++) NIB[48 + i] = i;
for (let i = 0; i < 6; i++) { NIB[97 + i] = 10 + i; NIB[65 + i] = 10 + i; }
const POW10 = [1, 10, 100, 1000];

/** Days since 1970-01-01 of a proleptic Gregorian date, year >= 0 (no Date.UTC: it maps years 0 to 99 to 1900 to 1999). */
export function civilDays(y: number, m: number, d: number): number {
  if (m <= 2) y -= 1;
  const era = (y / 400) | 0;
  const yoe = y - era * 400;
  const mp = m > 2 ? m - 3 : m + 9;
  const doy = (((153 * mp + 2) / 5) | 0) + d - 1;
  const doe = yoe * 365 + ((yoe / 4) | 0) - ((yoe / 100) | 0) + doy;
  return era * 146097 + doe - 719468;
}

function textInt(b: Uint8Array, p: number, n: number): number {
  let i = p; const e = p + n; let neg = false; let v = 0;
  if (n === 0) fail('digit');
  if (b[i] === 45) { neg = true; i++; if (i === e) fail('digit'); }
  for (; i < e; i++) { const d = b[i]! - 48; if (d < 0 || d > 9) fail('digit'); v = v * 10 + d; }
  return neg ? 0 - v : v;
}
function textInt8Big(b: Uint8Array, p: number, n: number): bigint {
  let i = p; const e = p + n; let neg = false;
  if (n === 0) fail('digit');
  if (b[i] === 45) { neg = true; i++; }
  const nd = e - i;
  if (nd <= 0) fail('digit');
  if (nd <= 15) {
    let v = 0;
    for (; i < e; i++) { const d = b[i]! - 48; if (d < 0 || d > 9) fail('digit'); v = v * 10 + d; }
    return BigInt(neg ? 0 - v : v);
  }
  let hi = 0; let lo = 0; const split = e - 9;
  for (; i < split; i++) { const d = b[i]! - 48; if (d < 0 || d > 9) fail('digit'); hi = hi * 10 + d; }
  for (; i < e; i++) { const d = b[i]! - 48; if (d < 0 || d > 9) fail('digit'); lo = lo * 10 + d; }
  const r = BigInt(hi) * 1000000000n + BigInt(lo);
  return neg ? -r : r;
}
function textInt8Num(b: Uint8Array, p: number, n: number): number {
  let i = p; const e = p + n; let neg = false;
  if (n === 0) fail('digit');
  if (b[i] === 45) { neg = true; i++; }
  const nd = e - i;
  if (nd <= 0) fail('digit');
  let v = 0;
  if (nd <= 15) {
    for (; i < e; i++) { const d = b[i]! - 48; if (d < 0 || d > 9) fail('digit'); v = v * 10 + d; }
  } else {
    let hi = 0; let lo = 0; const split = e - 9;
    for (; i < split; i++) { const d = b[i]! - 48; if (d < 0 || d > 9) fail('digit'); hi = hi * 10 + d; }
    for (; i < e; i++) { const d = b[i]! - 48; if (d < 0 || d > 9) fail('digit'); lo = lo * 10 + d; }
    v = hi * 1000000000 + lo;
    if (v > MAX_SAFE) fail('range');
  }
  return neg ? 0 - v : v;
}
function pad4(v: number): string { return v < 10 ? '000' + v : v < 100 ? '00' + v : v < 1000 ? '0' + v : '' + v; }
function numericBin(b: Uint8Array, dv: DataView, p: number, n: number): string {
  if (n < 8) fail('len');
  const nd = dv.getInt16(p); const weight = dv.getInt16(p + 2); const sign = dv.getUint16(p + 4); const dscale = dv.getInt16(p + 6);
  if (sign === 0xc000) return 'NaN';
  if (sign === 0xd000) return 'Infinity';
  if (sign === 0xf000) return '-Infinity';
  if (n !== 8 + 2 * nd) fail('len');
  let s = sign === 0x4000 ? '-' : '';
  if (weight < 0) s += '0';
  else for (let d = 0; d <= weight; d++) { const v = d < nd ? dv.getInt16(p + 8 + 2 * d) : 0; s += d === 0 ? '' + v : pad4(v); }
  if (dscale > 0) {
    s += '.';
    let got = 0;
    for (let j = 1; got < dscale; j++) { const idx = weight + j; const v = idx >= 0 && idx < nd ? dv.getInt16(p + 8 + 2 * idx) : 0; s += pad4(v); got += 4; }
    if (got > dscale) s = s.slice(0, s.length - (got - dscale));
  }
  return s;
}
function tsText(b: Uint8Array, p: number, n: number): Date {
  if (n < 22) fail('len');
  const y = (b[p]! - 48) * 1000 + (b[p + 1]! - 48) * 100 + (b[p + 2]! - 48) * 10 + (b[p + 3]! - 48);
  const mo = (b[p + 5]! - 48) * 10 + b[p + 6]! - 48;
  const d = (b[p + 8]! - 48) * 10 + b[p + 9]! - 48;
  const h = (b[p + 11]! - 48) * 10 + b[p + 12]! - 48;
  const mi = (b[p + 14]! - 48) * 10 + b[p + 15]! - 48;
  const s = (b[p + 17]! - 48) * 10 + b[p + 18]! - 48;
  let i = p + 19; let ms = 0;
  if (b[i] === 46) {
    i++; let k = 0;
    while (b[i]! >= 48 && b[i]! <= 57) { if (k < 3) ms = ms * 10 + (b[i]! - 48); k++; i++; }
    if (k < 3) ms *= POW10[3 - k]!;
  }
  const sg = b[i] === 45 ? -1 : 1; i++;
  const oh = (b[i]! - 48) * 10 + b[i + 1]! - 48; i += 2;
  const om = b[i] === 58 ? (b[i + 1]! - 48) * 10 + b[i + 2]! - 48 : 0;
  return new Date(((((civilDays(y, mo, d) * 24 + h) * 60 + mi) * 60 + s) * 1000) + ms - sg * (oh * 60 + om) * 60000);
}
function dateText(b: Uint8Array, p: number, n: number): Date {
  if (n !== 10) fail('len');
  const y = (b[p]! - 48) * 1000 + (b[p + 1]! - 48) * 100 + (b[p + 2]! - 48) * 10 + (b[p + 3]! - 48);
  const mo = (b[p + 5]! - 48) * 10 + b[p + 6]! - 48;
  const d = (b[p + 8]! - 48) * 10 + b[p + 9]! - 48;
  return new Date(civilDays(y, mo, d) * 86400000);
}
function uuidBin(b: Uint8Array, p: number, n: number): string {
  if (n !== 16) fail('len');
  return HEX[b[p]!]! + HEX[b[p + 1]!]! + HEX[b[p + 2]!]! + HEX[b[p + 3]!]! + '-' + HEX[b[p + 4]!]! + HEX[b[p + 5]!]! + '-' + HEX[b[p + 6]!]! + HEX[b[p + 7]!]! + '-' +
    HEX[b[p + 8]!]! + HEX[b[p + 9]!]! + '-' + HEX[b[p + 10]!]! + HEX[b[p + 11]!]! + HEX[b[p + 12]!]! + HEX[b[p + 13]!]! + HEX[b[p + 14]!]! + HEX[b[p + 15]!]!;
}
function byteaText(b: Uint8Array, p: number, n: number): Uint8Array {
  if (n < 2 || (n & 1) || b[p] !== 92 || b[p + 1] !== 120) fail('len');
  const m = (n - 2) >> 1; const out = new Uint8Array(m); let q = p + 2;
  for (let i = 0; i < m; i++) { const hi = NIB[b[q]!]!; const lo = NIB[b[q + 1]!]!; if ((hi | lo) < 0) fail('digit'); out[i] = (hi << 4) | lo; q += 2; }
  return out;
}

type Fn = (b: Uint8Array, dv: DataView, p: number, n: number) => unknown;
export interface Codec {
  /** Function form: used by the interpreter and as a helper by generated code. */
  fn: Fn;
  /** Inline snippet for generated code; assigns to `v`, may use `b`, `dv`, `q`, `n`, `fail`. Absent: generated code calls the function. */
  inline?: string;
}
const wrongLen = (k: number) => `if (n !== ${k}) fail('len');`;
export const CODECS: Record<string, Codec> = {
  'int2.t': { fn: (b, _dv, p, n) => textInt(b, p, n) },
  'int2.b': { fn: (_b, dv, p, n) => { if (n !== 2) fail('len'); return dv.getInt16(p); }, inline: `${wrongLen(2)} v = dv.getInt16(q);` },
  'int4.t': { fn: (b, _dv, p, n) => textInt(b, p, n) },
  'int4.b': { fn: (_b, dv, p, n) => { if (n !== 4) fail('len'); return dv.getInt32(p); }, inline: `${wrongLen(4)} v = dv.getInt32(q);` },
  'int8b.t': { fn: (b, _dv, p, n) => textInt8Big(b, p, n) },
  'int8b.b': { fn: (_b, dv, p, n) => { if (n !== 8) fail('len'); return dv.getBigInt64(p); }, inline: `${wrongLen(8)} v = dv.getBigInt64(q);` },
  'int8n.t': { fn: (b, _dv, p, n) => textInt8Num(b, p, n) },
  'int8n.b': {
    fn: (_b, dv, p, n) => { if (n !== 8) fail('len'); const hi = dv.getInt32(p); const v = hi * 4294967296 + dv.getUint32(p + 4); if (v > MAX_SAFE || v < -MAX_SAFE) fail('range'); return v; },
    inline: `${wrongLen(8)} v = dv.getInt32(q) * 4294967296 + dv.getUint32(q + 4); if (v > 9007199254740991 || v < -9007199254740991) fail('range');`,
  },
  'float8.t': { fn: (b, _dv, p, n) => { if (n === 0) fail('len'); return Number(strAscii(b, p, p + n)); } },
  'float8.b': { fn: (_b, dv, p, n) => { if (n !== 8) fail('len'); return dv.getFloat64(p); }, inline: `${wrongLen(8)} v = dv.getFloat64(q);` },
  'numeric.t': { fn: (b, _dv, p, n) => strAscii(b, p, p + n) },
  'numeric.b': { fn: (b, dv, p, n) => numericBin(b, dv, p, n) },
  'bool.t': { fn: (b, _dv, p, n) => { if (n !== 1) fail('len'); return b[p] === 116; }, inline: `${wrongLen(1)} v = b[q] === 116;` },
  'bool.b': { fn: (b, _dv, p, n) => { if (n !== 1) fail('len'); return b[p] !== 0; }, inline: `${wrongLen(1)} v = b[q] !== 0;` },
  'text.t': { fn: (b, _dv, p, n) => strFrom(b, p, p + n) },
  'text.b': { fn: (b, _dv, p, n) => strFrom(b, p, p + n) },
  'timestamptz.t': { fn: (b, _dv, p, n) => tsText(b, p, n) },
  'timestamptz.b': {
    fn: (_b, dv, p, n) => { if (n !== 8) fail('len'); const hi = dv.getInt32(p); return new Date(hi * 4294967 + Math.floor((hi * 296 + dv.getUint32(p + 4)) / 1000) + 946684800000); },
    inline: `${wrongLen(8)} { const hi = dv.getInt32(q); v = new Date(hi * 4294967 + Math.floor((hi * 296 + dv.getUint32(q + 4)) / 1000) + 946684800000); }`,
  },
  'date.t': { fn: (b, _dv, p, n) => dateText(b, p, n) },
  'date.b': { fn: (_b, dv, p, n) => { if (n !== 4) fail('len'); return new Date((dv.getInt32(p) + 10957) * 86400000); }, inline: `${wrongLen(4)} v = new Date((dv.getInt32(q) + 10957) * 86400000);` },
  'uuid.t': { fn: (b, _dv, p, n) => { if (n !== 36) fail('len'); return strAscii(b, p, p + n); } },
  'uuid.b': { fn: (b, _dv, p, n) => uuidBin(b, p, n) },
  'bytea.t': { fn: (b, _dv, p, n) => byteaText(b, p, n) },
  'bytea.b': { fn: (b, _dv, p, n) => b.slice(p, p + n), inline: `v = b.slice(q, q + n);` },
  'jsonb.t': { fn: (b, _dv, p, n) => JSON.parse(strFrom(b, p, p + n)) },
  'jsonb.b': { fn: (b, _dv, p, n) => { if (n < 1 || b[p] !== 1) fail('ver'); return JSON.parse(strFrom(b, p + 1, p + n)); } },
};
export const codecKey = (t: TypeName, f: Fmt) => `${t}.${f === 'text' ? 't' : 'b'}`;
/** Planted decoder faults: a type read at the wrong width (int8 binary through a 32-bit read). Used only by the planted-fault checks. */
export const PLANTED_CODECS: Record<string, Codec> = {
  'int8b.b': { fn: (_b, dv, p, n) => { if (n !== 8) fail('len'); return BigInt(dv.getInt32(p)); }, inline: `${wrongLen(8)} v = BigInt(dv.getInt32(q));` },
};
/** What generated code receives as `h`. */
export const HELPERS: Record<string, unknown> = { fail, ...Object.fromEntries(Object.entries(CODECS).map(([k, c]) => [k, c.fn])), strFrom, strAscii };
export const PLANTED_HELPERS: Record<string, unknown> = { ...HELPERS, 'int8b.b': PLANTED_CODECS['int8b.b']!.fn };
