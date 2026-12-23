// MySQL and MariaDB helpers: binary protocol values (little-endian) for results and for
// COM_STMT_EXECUTE parameters. Temporals are strings in the server's text form (FS-09b). The
// session pins character_set_results=utf8mb4 and time_zone='+00:00'.
import { asBytes, asInteger, asString, copyBytes, fail, load8, need, room, scratch8, scratchView, toSafeNumber, utf8, utf8Length, writeBytes, writeUtf8 } from "./common.ts";

export function u16le(b: Uint8Array, s: number): number {
  return b[s]! | (b[s + 1]! << 8);
}
export function u32le(b: Uint8Array, s: number): number {
  return (b[s]! | (b[s + 1]! << 8) | (b[s + 2]! << 16) | (b[s + 3]! << 24)) >>> 0;
}

export function int1(b: Uint8Array, s: number, e: number): number {
  need(s, e, 1);
  return (b[s]! << 24) >> 24;
}
export function uint1(b: Uint8Array, s: number, e: number): number {
  need(s, e, 1);
  return b[s]!;
}
export function int2(b: Uint8Array, s: number, e: number): number {
  need(s, e, 2);
  return (u16le(b, s) << 16) >> 16;
}
export function uint2(b: Uint8Array, s: number, e: number): number {
  need(s, e, 2);
  return u16le(b, s);
}
/** MEDIUMINT travels in 4 bytes. */
export function int4(b: Uint8Array, s: number, e: number): number {
  need(s, e, 4);
  return u32le(b, s) | 0;
}
export function uint4(b: Uint8Array, s: number, e: number): number {
  need(s, e, 4);
  return u32le(b, s);
}
export function int8(b: Uint8Array, s: number, e: number): bigint {
  need(s, e, 8);
  return load8(b, s).getBigInt64(0, true);
}
export function uint8(b: Uint8Array, s: number, e: number): bigint {
  need(s, e, 8);
  return load8(b, s).getBigUint64(0, true);
}
export function int8Number(b: Uint8Array, s: number, e: number): number {
  return toSafeNumber(int8(b, s, e));
}
export function uint8Number(b: Uint8Array, s: number, e: number): number {
  return toSafeNumber(uint8(b, s, e));
}
export function float4(b: Uint8Array, s: number, e: number): number {
  need(s, e, 4);
  for (let i = 0; i < 4; i++) scratch8[i] = b[s + i]!;
  return scratchView.getFloat32(0, true);
}
export function float8(b: Uint8Array, s: number, e: number): number {
  need(s, e, 8);
  return load8(b, s).getFloat64(0, true);
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}
/** `decimals` is the column definition's; 0x1f means "not fixed" and prints 6. */
function fraction(micros: number, decimals: number): string {
  if (decimals === 0 && micros === 0) return "";
  const digits = pad(micros, 6);
  if (decimals >= 1 && decimals <= 6) {
    if (!digits.endsWith("000000".slice(decimals))) fail("malformed", "more fraction digits than the column has");
    return `.${digits.slice(0, decimals)}`;
  }
  return `.${digits}`;
}

function datePart(b: Uint8Array, s: number): string {
  const year = u16le(b, s);
  const month = b[s + 2]!;
  const day = b[s + 3]!;
  if (year > 9999 || month > 12 || day > 31) fail("out-of-range", "date field");
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}
function timePart(hours: number, minute: number, second: number, micros: number, decimals: number): string {
  if (minute > 59 || second > 59 || micros > 999999) fail("out-of-range", "time field");
  return `${pad(hours, 2)}:${pad(minute, 2)}:${pad(second, 2)}${fraction(micros, decimals)}`;
}

export function date(b: Uint8Array, s: number, e: number): string {
  if (e === s) return "0000-00-00";
  need(s, e, 4);
  return datePart(b, s);
}
export function datetime(b: Uint8Array, s: number, e: number, decimals: number): string {
  const n = e - s;
  if (n !== 0 && n !== 4 && n !== 7 && n !== 11) fail("invalid-length", "datetime is 0, 4, 7 or 11 bytes");
  const day = n === 0 ? "0000-00-00" : datePart(b, s);
  if (n < 7) return `${day} ${timePart(0, 0, 0, 0, decimals)}`;
  if (b[s + 4]! > 23) fail("out-of-range", "hour");
  return `${day} ${timePart(b[s + 4]!, b[s + 5]!, b[s + 6]!, n === 11 ? u32le(b, s + 7) : 0, decimals)}`;
}
export function time(b: Uint8Array, s: number, e: number, decimals: number): string {
  const n = e - s;
  if (n === 0) return timePart(0, 0, 0, 0, decimals);
  if (n !== 8 && n !== 12) fail("invalid-length", "time is 0, 8 or 12 bytes");
  if (b[s]! > 1 || b[s + 5]! > 23) fail("out-of-range", "time field");
  const hours = u32le(b, s + 1) * 24 + b[s + 5]!;
  if (hours > 838) fail("out-of-range", "TIME beyond 838 hours");
  return `${b[s] === 1 ? "-" : ""}${timePart(hours, b[s + 6]!, b[s + 7]!, n === 12 ? u32le(b, s + 8) : 0, decimals)}`;
}

export function text(b: Uint8Array, s: number, e: number): string {
  return utf8(b, s, e);
}
const DECIMAL = /^-?\d+(?:\.\d+)?$/;
/** The digit-shape check catches a result that is not in an ASCII-compatible set (FS-09b). */
export function decimal(b: Uint8Array, s: number, e: number): string {
  const value = utf8(b, s, e);
  return DECIMAL.test(value) ? value : fail("malformed", "not a decimal");
}
export function bytes(b: Uint8Array, s: number, e: number): Uint8Array {
  return copyBytes(b, s, e);
}

// Text protocol: the same value as the server's ASCII, one per column (FS-09b). A shape with a FLOAT
// column has no text decoder.

function matched(b: Uint8Array, s: number, e: number, pattern: RegExp, what: string): string {
  const value = utf8(b, s, e);
  return pattern.test(value) ? value : fail("malformed", `not ${what}`);
}
/** Digits of any length, so that ZEROFILL reads; the range is the column type's. */
const INTEGER = /^-?\d+$/;
function textInteger(min: number, max: number): (b: Uint8Array, s: number, e: number) => number {
  return (b, s, e) => {
    const n = Number(matched(b, s, e, INTEGER, "an integer"));
    return n < min || n > max ? fail("out-of-range", "outside the column type") : n;
  };
}
export const textInt1 = textInteger(-128, 127);
export const textUint1 = textInteger(0, 255);
export const textInt2 = textInteger(-32768, 32767);
export const textUint2 = textInteger(0, 65535);
export const textInt4 = textInteger(-2147483648, 2147483647);
export const textUint4 = textInteger(0, 4294967295);
function textBig(min: bigint, max: bigint): (b: Uint8Array, s: number, e: number) => bigint {
  return (b, s, e) => {
    const n = BigInt(matched(b, s, e, INTEGER, "an integer"));
    return n < min || n > max ? fail("out-of-range", "outside the column type") : n;
  };
}
export const textInt8 = textBig(-9223372036854775808n, 9223372036854775807n);
export const textUint8 = textBig(0n, 18446744073709551615n);
export function textInt8Number(b: Uint8Array, s: number, e: number): number {
  return toSafeNumber(textInt8(b, s, e));
}
export function textUint8Number(b: Uint8Array, s: number, e: number): number {
  return toSafeNumber(textUint8(b, s, e));
}
export function textDouble(b: Uint8Array, s: number, e: number): number {
  const n = Number(matched(b, s, e, /^-?\d+(?:\.\d+)?(?:e-?\d+)?$/, "a double"));
  return Number.isFinite(n) ? n : fail("out-of-range", "double");
}
export function textDate(b: Uint8Array, s: number, e: number): string {
  return matched(b, s, e, /^\d{4}-\d\d-\d\d$/, "a date");
}
export function textDatetime(b: Uint8Array, s: number, e: number): string {
  return matched(b, s, e, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{1,6})?$/, "a datetime");
}
export function textTime(b: Uint8Array, s: number, e: number): string {
  return matched(b, s, e, /^-?\d{2,3}:\d\d:\d\d(?:\.\d{1,6})?$/, "a time");
}

/** A text row has no header and no bitmap: 0xfb is NULL, anything else a length-encoded string. */
export function textNull(b: Uint8Array, o: number, end: number): boolean {
  if (o >= end) fail("malformed", "truncated row");
  return b[o] === 0xfb;
}

let lenencStart = 0;
/** Reads a length-encoded length at `o`, leaves the value start in `valueStart()`. */
export function lenenc(b: Uint8Array, o: number, end: number): number {
  if (o >= end) fail("malformed", "truncated length");
  const first = b[o]!;
  const size = first < 0xfb ? 1 : first === 0xfc ? 3 : first === 0xfd ? 4 : first === 0xfe ? 9 : fail("malformed", "length prefix");
  if (size > end - o) fail("malformed", "truncated length");
  let n = first;
  if (size === 3) n = u16le(b, o + 1);
  else if (size === 4) n = u16le(b, o + 1) | (b[o + 3]! << 16);
  else if (size === 9) n = u32le(b, o + 1) + u32le(b, o + 5) * 4294967296;
  if (n > end - o - size) fail("malformed", "length out of bounds");
  lenencStart = o + size;
  return n;
}
export function valueStart(): number {
  return lenencStart;
}

/** The binary row's NULL bitmap starts at bit 2. `at` is the packet header. */
export function isNull(b: Uint8Array, at: number, column: number): boolean {
  return (b[at + 1 + ((column + 2) >> 3)]! & (1 << ((column + 2) & 7))) !== 0;
}

/** Start of a fixed-width value, bounded by the packet. */
export function fixed(o: number, n: number, end: number): number {
  return o + n <= end ? o + n : fail("malformed", "truncated row");
}

// Parameter encoders: the value bytes of COM_STMT_EXECUTE. The parameter type code is in the
// type file. Each returns the end of what it wrote (ADR 059).

function writeInt(value: bigint, width: number, out: Uint8Array, at: number): number {
  room(out, at, width);
  let rest = BigInt.asUintN(width * 8, value);
  for (let i = 0; i < width; i++) {
    out[at + i] = Number(rest & 255n);
    rest >>= 8n;
  }
  return at + width;
}
function integer(width: number, min: bigint, max: bigint): (v: unknown, out: Uint8Array, at: number) => number {
  return (v, out, at) => writeInt(asInteger(v, min, max), width, out, at);
}
export const encodeInt1 = integer(1, -128n, 127n);
export const encodeUint1 = integer(1, 0n, 255n);
export const encodeInt2 = integer(2, -32768n, 32767n);
export const encodeUint2 = integer(2, 0n, 65535n);
export const encodeInt3 = integer(4, -8388608n, 8388607n);
export const encodeUint3 = integer(4, 0n, 16777215n);
export const encodeInt4 = integer(4, -2147483648n, 2147483647n);
export const encodeUint4 = integer(4, 0n, 4294967295n);
export const encodeInt8 = integer(8, -9223372036854775808n, 9223372036854775807n);
export const encodeUint8 = integer(8, 0n, 18446744073709551615n);

export function encodeYear(v: unknown, out: Uint8Array, at: number): number {
  const year = asInteger(v, 0n, 2155n);
  if (year !== 0n && year < 1901n) fail("out-of-range", "YEAR is 0 or 1901 to 2155");
  return writeInt(year, 2, out, at);
}
/** FLOAT and DOUBLE are both sent as DOUBLE, so the client never rounds. */
export function encodeDouble(v: unknown, out: Uint8Array, at: number): number {
  if (typeof v !== "number") fail("unsupported-value", "expected a number");
  if (!Number.isFinite(v)) fail("out-of-range", "the server has no NaN or Infinity");
  room(out, at, 8);
  scratchView.setFloat64(0, v, true);
  out.set(scratch8, at);
  return at + 8;
}

function lenencSize(n: number): number {
  return n < 251 ? 1 : n < 65536 ? 3 : n < 16777216 ? 4 : 9;
}
function writeLenenc(n: number, out: Uint8Array, at: number): number {
  const size = lenencSize(n);
  if (size === 1) out[at] = n;
  else {
    out[at] = size === 3 ? 0xfc : size === 4 ? 0xfd : 0xfe;
    let rest = n;
    for (let i = 1; i < size; i++) {
      out[at + i] = rest % 256;
      rest = Math.floor(rest / 256);
    }
  }
  return at + size;
}
export function encodeText(v: unknown, out: Uint8Array, at: number): number {
  const value = asString(v);
  const n = utf8Length(value);
  room(out, at, lenencSize(n) + n);
  return writeUtf8(value, n, out, writeLenenc(n, out, at));
}
export function encodeBytes(v: unknown, out: Uint8Array, at: number): number {
  const value = asBytes(v);
  room(out, at, lenencSize(value.length) + value.length);
  return writeBytes(value, out, writeLenenc(value.length, out, at));
}
export function encodeDecimal(v: unknown, out: Uint8Array, at: number): number {
  if (typeof v === "bigint") return encodeText(String(v), out, at);
  if (typeof v === "number") {
    if (!Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v))) fail("out-of-range", "not an exact decimal; pass a string or a bigint");
    return encodeText(String(v), out, at);
  }
  return DECIMAL.test(asString(v)) ? encodeText(v, out, at) : fail("unsupported-value", "not a decimal");
}

function calendar(value: string, pattern: RegExp): RegExpExecArray {
  return pattern.exec(value) ?? fail("unsupported-value", "not a temporal in the server's text form");
}
function writeTemporal(fields: number[], widths: number[], out: Uint8Array, at: number): number {
  let n = 0;
  for (const width of widths) n += width;
  room(out, at, 1 + n);
  out[at] = n;
  let o = at + 1;
  for (let i = 0; i < widths.length; i++) o = writeInt(BigInt(fields[i]!), widths[i]!, out, o);
  return o;
}
function checkFields(fields: number[], max: number[]): void {
  for (let i = 0; i < fields.length; i++) if (fields[i]! > max[i]!) fail("out-of-range", "temporal field");
}
export function encodeDate(v: unknown, out: Uint8Array, at: number): number {
  const m = calendar(asString(v), /^(\d{4})-(\d\d)-(\d\d)$/);
  const fields = [Number(m[1]), Number(m[2]), Number(m[3])];
  checkFields(fields, [9999, 12, 31]);
  return writeTemporal(fields, [2, 1, 1], out, at);
}
export function encodeDatetime(v: unknown, out: Uint8Array, at: number): number {
  const m = calendar(asString(v), /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d{1,6}))?$/);
  const fields = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i]));
  fields.push(Number((m[7] ?? "").padEnd(6, "0")));
  checkFields(fields, [9999, 12, 31, 23, 59, 59, 999999]);
  return writeTemporal(fields, [2, 1, 1, 1, 1, 1, 4], out, at);
}
export function encodeTime(v: unknown, out: Uint8Array, at: number): number {
  const m = calendar(asString(v), /^(-?)(\d{2,3}):(\d\d):(\d\d)(?:\.(\d{1,6}))?$/);
  const hours = Number(m[2]);
  const fields = [m[1] === "-" ? 1 : 0, Math.floor(hours / 24), hours % 24, Number(m[3]), Number(m[4]), Number((m[5] ?? "").padEnd(6, "0"))];
  checkFields(fields, [1, 34, 23, 59, 59, 999999]);
  if (hours > 838) fail("out-of-range", "TIME beyond 838 hours");
  return writeTemporal(fields, [1, 4, 1, 1, 1, 4], out, at);
}
