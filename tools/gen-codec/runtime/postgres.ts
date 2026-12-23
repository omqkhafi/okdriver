// PostgreSQL helpers: binary decoders for the fixed list (ADR 016, FS-21, FS-09), arrays, ranges,
// and text-format parameter encoders (the server decides parameter types, ADR 015).
import { asBytes, asInteger, asString, copyBytes, fail, load8, need, room, toSafeNumber, utf8, utf8Length, writeAscii, writeUtf8 } from "./common.ts";

export interface Interval {
  months: number;
  days: number;
  microseconds: bigint;
}
export interface Range<T> {
  empty: boolean;
  lower: T | null;
  upper: T | null;
  lowerInclusive: boolean;
  upperInclusive: boolean;
}
export type Element<T> = (b: Uint8Array, s: number, e: number) => T;
export type PgArray<T> = (T | null | PgArray<T>)[];

export function u16(b: Uint8Array, s: number): number {
  return (b[s]! << 8) | b[s + 1]!;
}
export function i32(b: Uint8Array, s: number): number {
  return (b[s]! << 24) | (b[s + 1]! << 16) | (b[s + 2]! << 8) | b[s + 3]!;
}

/** The int32 length of the value that starts at `o`: -1 for NULL, else bounded by `end`. */
export function field(b: Uint8Array, o: number, end: number): number {
  if (o + 4 > end) fail("malformed", "truncated length");
  const n = i32(b, o);
  if (n < -1 || n > end - o - 4) fail("malformed", "length out of bounds");
  return n;
}

export function int4(b: Uint8Array, s: number, e: number): number {
  need(s, e, 4);
  return i32(b, s);
}
export function int8(b: Uint8Array, s: number, e: number): bigint {
  need(s, e, 8);
  return load8(b, s).getBigInt64(0);
}
export function int8Number(b: Uint8Array, s: number, e: number): number {
  return toSafeNumber(int8(b, s, e));
}
export function float8(b: Uint8Array, s: number, e: number): number {
  need(s, e, 8);
  return load8(b, s).getFloat64(0);
}
export function text(b: Uint8Array, s: number, e: number): string {
  return utf8(b, s, e);
}

const NUMERIC = /^(?:-?\d+(?:\.\d+)?|NaN|-?Infinity)$/;

export function numeric(b: Uint8Array, s: number, e: number): string {
  const value = utf8(b, s, e);
  return NUMERIC.test(value) ? value : fail("malformed", "not a numeric");
}
/** Opt-in only: the nearest double. A finite value that overflows a double is an error. */
export function numericNumber(b: Uint8Array, s: number, e: number): number {
  const value = numeric(b, s, e);
  const n = Number(value);
  return Number.isFinite(n) || value === "NaN" || value.endsWith("Infinity") ? n : fail("out-of-range", "numeric overflows a double");
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

function fraction(micros: number): string {
  if (micros === 0) return "";
  let digits = pad(micros, 6);
  while (digits.endsWith("0")) digits = digits.slice(0, -1);
  return `.${digits}`;
}

/** `micros` is in [0, 86400000000]. */
function clock(micros: number): string {
  const seconds = Math.floor(micros / 1000000);
  return `${pad(Math.floor(seconds / 3600), 2)}:${pad(Math.floor(seconds / 60) % 60, 2)}:${pad(seconds % 60, 2)}${fraction(micros - seconds * 1000000)}`;
}

/** Proleptic Gregorian date of a day count from 2000-01-01, in PostgreSQL's ISO style. */
function civil(days: number, rest: string): string {
  const z = days + 10957 + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  return `${pad(year > 0 ? year : 1 - year, 4)}-${pad(month, 2)}-${pad(day, 2)}${rest}${year > 0 ? "" : " BC"}`;
}

export function date(b: Uint8Array, s: number, e: number): string {
  need(s, e, 4);
  const days = i32(b, s);
  if (days === 2147483647) return "infinity";
  if (days === -2147483648) return "-infinity";
  return civil(days, "");
}

// Microseconds do not fit a double, so the day and the time of day come from the two 32-bit
// halves: 86400000000 = 8192 * 10546875, and floor(us / 8192) stays below 2^50.
function moment(b: Uint8Array, s: number, e: number, zone: string): string {
  need(s, e, 8);
  const hi = i32(b, s);
  const lo = i32(b, s + 4) >>> 0;
  if (hi === 2147483647 && lo === 4294967295) return "infinity";
  if (hi === -2147483648 && lo === 0) return "-infinity";
  const q = hi * 524288 + (lo >>> 13);
  const days = Math.floor(q / 10546875);
  const micros = (q - days * 10546875) * 8192 + (lo & 8191);
  return civil(days, ` ${clock(micros)}${zone}`);
}
export function timestamp(b: Uint8Array, s: number, e: number): string {
  return moment(b, s, e, "");
}
export function timestamptz(b: Uint8Array, s: number, e: number): string {
  return moment(b, s, e, "+00");
}

export function timetz(b: Uint8Array, s: number, e: number): string {
  need(s, e, 12);
  const micros = i32(b, s) * 4294967296 + (i32(b, s + 4) >>> 0);
  const west = i32(b, s + 8);
  if (micros < 0 || micros > 86400000000 || west < -57599 || west > 57599) fail("out-of-range", "timetz");
  const abs = Math.abs(west);
  const minutes = Math.floor(abs / 60) % 60;
  const seconds = abs % 60;
  const tail = seconds !== 0 ? `:${pad(minutes, 2)}:${pad(seconds, 2)}` : minutes !== 0 ? `:${pad(minutes, 2)}` : "";
  return `${clock(micros)}${west > 0 ? "-" : "+"}${pad(Math.floor(abs / 3600), 2)}${tail}`;
}

export function interval(b: Uint8Array, s: number, e: number): Interval | "infinity" | "-infinity" {
  need(s, e, 16);
  const microseconds = load8(b, s).getBigInt64(0);
  const days = i32(b, s + 8);
  const months = i32(b, s + 12);
  if (months === 2147483647 && days === 2147483647 && microseconds === 9223372036854775807n) return "infinity";
  if (months === -2147483648 && days === -2147483648 && microseconds === -9223372036854775808n) return "-infinity";
  return { months, days, microseconds };
}

export function bytea(b: Uint8Array, s: number, e: number): Uint8Array {
  return copyBytes(b, s, e);
}

let cursor = 0;

export function array<T>(b: Uint8Array, s: number, e: number, oid: number, element: Element<T>): PgArray<T> {
  if (e - s < 12) fail("malformed", "short array header");
  const dims = i32(b, s);
  if (dims < 0 || dims > 6) fail("malformed", "array dimensions");
  if (i32(b, s + 8) !== oid) fail("malformed", "array element type");
  if (s + 12 + dims * 8 > e) fail("malformed", "short array header");
  // Bounds the element count by the bytes present, so a hostile header cannot force a huge array.
  let total = 1;
  for (let d = 0; d < dims; d++) {
    const length = i32(b, s + 12 + d * 8);
    if (length < 1 || (total *= length) > (e - s) / 4) fail("malformed", "array length");
    if (i32(b, s + 16 + d * 8) !== 1) fail("out-of-range", "array lower bound is not 1");
  }
  cursor = s + 12 + dims * 8;
  const out = dims === 0 ? [] : level(b, s, e, dims, 0, element);
  if (cursor !== e) fail("malformed", "trailing bytes in array");
  return out;
}

function level<T>(b: Uint8Array, s: number, e: number, dims: number, d: number, element: Element<T>): PgArray<T> {
  const length = i32(b, s + 12 + d * 8);
  const out: PgArray<T> = new Array(length);
  for (let i = 0; i < length; i++) {
    if (d + 1 < dims) {
      out[i] = level(b, s, e, dims, d + 1, element);
      continue;
    }
    const n = field(b, cursor, e);
    const start = cursor + 4;
    cursor = n < 0 ? start : start + n;
    out[i] = n < 0 ? null : element(b, start, start + n);
  }
  return out;
}

export function range<T>(b: Uint8Array, s: number, e: number, element: Element<T>): Range<T> {
  if (e - s < 1) fail("malformed", "empty range value");
  const flags = b[s]!;
  if ((flags & 0xe0) !== 0) fail("malformed", "range flags");
  const empty = (flags & 1) !== 0;
  let o = s + 1;
  let lower: T | null = null;
  let upper: T | null = null;
  if (!empty && (flags & 8) === 0) {
    const n = field(b, o, e);
    if (n < 0) fail("malformed", "NULL range bound");
    lower = element(b, o + 4, o + 4 + n);
    o += 4 + n;
  }
  if (!empty && (flags & 16) === 0) {
    const n = field(b, o, e);
    if (n < 0) fail("malformed", "NULL range bound");
    upper = element(b, o + 4, o + 4 + n);
    o += 4 + n;
  }
  if (o !== e) fail("malformed", "trailing bytes in range");
  return { empty, lower, upper, lowerInclusive: (flags & 2) !== 0, upperInclusive: (flags & 4) !== 0 };
}

// Parameter encoders. Each writes the text-format value at `at` and returns the end; the core
// takes the protocol length from that end, never from a capacity (ADR 059).

export function encodeInt4(v: unknown, out: Uint8Array, at: number): number {
  return writeAscii(String(asInteger(v, -2147483648n, 2147483647n)), out, at);
}
export function encodeInt8(v: unknown, out: Uint8Array, at: number): number {
  return writeAscii(String(asInteger(v, -9223372036854775808n, 9223372036854775807n)), out, at);
}
function floatText(v: number): string {
  return Object.is(v, -0) ? "-0" : String(v);
}
export function encodeFloat8(v: unknown, out: Uint8Array, at: number): number {
  if (typeof v !== "number") fail("unsupported-value", "expected a number");
  return writeAscii(floatText(v), out, at);
}
const NUMERIC_INPUT = /^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|NaN|[+-]?Infinity)$/;
export function encodeNumeric(v: unknown, out: Uint8Array, at: number): number {
  if (typeof v === "bigint") return writeAscii(String(v), out, at);
  if (typeof v === "number") {
    if (Number.isInteger(v) && !Number.isSafeInteger(v)) fail("out-of-range", "not a safe integer; pass a string or a bigint");
    return writeAscii(floatText(v), out, at);
  }
  const value = asString(v);
  return NUMERIC_INPUT.test(value) ? writeAscii(value, out, at) : fail("unsupported-value", "not a numeric");
}
export function encodeText(v: unknown, out: Uint8Array, at: number): number {
  const value = asString(v);
  if (value.includes("\u0000")) fail("unsupported-value", "PostgreSQL text cannot hold NUL");
  return writeUtf8(value, utf8Length(value), out, at);
}

// Temporal input is ISO only, so that the server reads it the same under every DateStyle.
function iso(pattern: RegExp): (v: unknown, out: Uint8Array, at: number) => number {
  return (v, out, at) => {
    const value = asString(v);
    return value === "infinity" || value === "-infinity" || pattern.test(value) ? writeAscii(value, out, at) : fail("unsupported-value", "not an ISO value");
  };
}
export const encodeDate = iso(/^\d{4,}-\d\d-\d\d(?: BC)?$/);
export const encodeTimestamp = iso(/^\d{4,}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{1,6})?(?: BC)?$/);
/** An offset is required: without one the session `TimeZone` would decide the instant. */
export const encodeTimestamptz = iso(/^\d{4,}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{1,6})?[+-]\d\d(?::\d\d(?::\d\d)?)?(?: BC)?$/);
export function encodeTimetz(v: unknown, out: Uint8Array, at: number): number {
  const value = asString(v);
  return /^\d\d:\d\d:\d\d(?:\.\d{1,6})?[+-]\d\d(?::\d\d(?::\d\d)?)?$/.test(value) ? writeAscii(value, out, at) : fail("unsupported-value", "not a timetz");
}

function int32Part(v: unknown): string {
  if (typeof v !== "number" || !Number.isInteger(v)) fail("unsupported-value", "interval months and days are integers");
  if (v < -2147483648 || v > 2147483647) fail("out-of-range", "interval months and days are int32");
  return v < 0 ? String(v) : `+${v}`;
}
export function encodeInterval(v: unknown, out: Uint8Array, at: number): number {
  if (v === "infinity" || v === "-infinity") return writeAscii(v, out, at);
  if (typeof v !== "object" || v === null) fail("unsupported-value", "expected an interval");
  const { months, days, microseconds } = v as Partial<Interval>;
  if (typeof microseconds !== "bigint") fail("unsupported-value", "interval microseconds are a bigint");
  const us = asInteger(microseconds, -9223372036854775808n, 9223372036854775807n);
  // Every field is signed: under IntervalStyle sql_standard a single leading sign spreads.
  return writeAscii(`${int32Part(months)} months ${int32Part(days)} days ${us < 0n ? "" : "+"}${us} microseconds`, out, at);
}

const HEX = "0123456789abcdef";
export function encodeBytea(v: unknown, out: Uint8Array, at: number): number {
  const bytes = asBytes(v);
  room(out, at, 2 + bytes.length * 2);
  out[at] = 0x5c;
  out[at + 1] = 0x78;
  for (let i = 0; i < bytes.length; i++) {
    out[at + 2 + i * 2] = HEX.charCodeAt(bytes[i]! >> 4);
    out[at + 3 + i * 2] = HEX.charCodeAt(bytes[i]! & 15);
  }
  return at + 2 + bytes.length * 2;
}

// Arrays and ranges as text literals, built from the element encoder's own text. Every element and
// bound is quoted, so no value can end the literal or read as NULL.

type Encode = (v: unknown, out: Uint8Array, at: number) => number;

/** The text an encoder writes, whatever its size. */
function written(encode: Encode, v: unknown): string {
  for (let size = 64; ; size *= 2) {
    const out = new Uint8Array(size);
    try {
      return utf8(out, 0, encode(v, out, 0));
    } catch (error) {
      if ((error as { code?: unknown }).code !== "buffer-too-small") throw error;
    }
  }
}
const quoted = (text: string): string => `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** PostgreSQL arrays are rectangular and have at most 6 dimensions; an empty one has none. */
function literal(element: Encode, value: unknown[], lengths: number[], d: number): string {
  if (value.length !== lengths[d]) fail("unsupported-value", "a nested array is rectangular");
  const parts: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (d + 1 < lengths.length) {
      if (!Array.isArray(item)) fail("unsupported-value", "a nested array is rectangular");
      parts.push(literal(element, item as unknown[], lengths, d + 1));
    } else parts.push(item === null ? "NULL" : quoted(written(element, item)));
  }
  return `{${parts.join(",")}}`;
}

export function arrayParameter(element: Encode): Encode {
  return (v, out, at) => {
    if (!Array.isArray(v)) fail("unsupported-value", "expected an array");
    const lengths: number[] = [];
    for (let level: unknown = v; Array.isArray(level); level = level[0]) {
      lengths.push(level.length);
      if (lengths.length > 6) fail("unsupported-value", "more than 6 dimensions");
    }
    if (lengths.length > 1 && lengths.includes(0)) fail("unsupported-value", "an empty nested array");
    const text = literal(element, v as unknown[], lengths, 0);
    return writeUtf8(text, utf8Length(text), out, at);
  };
}

export function rangeParameter(element: Encode): Encode {
  return (v, out, at) => {
    if (typeof v !== "object" || v === null) fail("unsupported-value", "expected a range");
    const { empty, lower, upper, lowerInclusive, upperInclusive } = v as Partial<Range<unknown>>;
    if (typeof empty !== "boolean" || typeof lowerInclusive !== "boolean" || typeof upperInclusive !== "boolean") fail("unsupported-value", "expected a range");
    if (lower === undefined || upper === undefined) fail("unsupported-value", "an unbounded side is null");
    if (empty) {
      if (lower !== null || upper !== null || lowerInclusive || upperInclusive) fail("unsupported-value", "an empty range has no bounds");
      return writeAscii("empty", out, at);
    }
    if ((lower === null && lowerInclusive) || (upper === null && upperInclusive)) fail("unsupported-value", "an unbounded side is not inclusive");
    const bound = (side: unknown): string => (side === null ? "" : quoted(written(element, side)));
    const text = `${lowerInclusive ? "[" : "("}${bound(lower)},${bound(upper)}${upperInclusive ? "]" : ")"}`;
    return writeUtf8(text, utf8Length(text), out, at);
  };
}
