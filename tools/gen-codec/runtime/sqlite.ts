// SQLite helpers. A binding returns values, not bytes, so a codec works on values. Integer cells
// are read in the binding's lossless mode (ADR 046 decision 4). The `service` functions are the
// checked-number rule of the carriers that only give numbers (FS-23: D1, Durable Objects).
import { asBytes, asString, asInteger, fail, MAX_SAFE, toSafeNumber, utf8Length } from "./common.ts";

export type SqliteValue = null | number | bigint | string | Uint8Array;

function cell(v: unknown): SqliteValue {
  if (v === null || typeof v === "number" || typeof v === "bigint" || typeof v === "string" || v instanceof Uint8Array) return v;
  return fail("malformed", "not a SQLite value");
}

/** An integer cell is a number up to 2^53-1 and an error beyond. REAL, TEXT, BLOB and NULL pass. */
export function checkedInteger(v: unknown): number | string | Uint8Array | null {
  const value = cell(v);
  return typeof value === "bigint" ? toSafeNumber(value) : value;
}
/** A column declared BIGINT, INT8 or UNSIGNED BIG INT keeps its integers as bigint. */
export function declaredBigint(v: unknown): SqliteValue {
  return cell(v);
}
/** Carriers that give numbers: an unsafe integer-valued number may be rounded, so it is refused. */
export function serviceNumber(v: unknown): number | string | Uint8Array | null {
  const value = cell(v);
  if (typeof value === "bigint") return toSafeNumber(value);
  if (typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)) fail("out-of-range", "integer beyond 2^53-1 may have been rounded");
  return value;
}

export function rawValue(v: unknown): string | Uint8Array | null {
  const value = cell(v);
  if (value === null || value instanceof Uint8Array) return value;
  return Object.is(value, -0) ? "-0.0" : String(value);
}

/** The value to hand to an embedded binding. A bigint is the exact path for 64-bit integers. */
export function bindValue(v: unknown): SqliteValue {
  if (v === null) return null;
  if (typeof v === "string") {
    utf8Length(v);
    return v;
  }
  if (typeof v === "bigint") return asInteger(v, -9223372036854775808n, 9223372036854775807n);
  if (typeof v === "number") {
    if (Number.isNaN(v)) fail("unsupported-value", "SQLite stores NaN as NULL");
    if (Number.isInteger(v) && !Number.isSafeInteger(v) && Math.abs(v) < 9223372036854775808) fail("out-of-range", "not a safe integer; pass a bigint");
    return v;
  }
  return asBytes(v);
}

/** The value to hand to a number-only service carrier. */
export function bindServiceValue(v: unknown): null | number | string | Uint8Array {
  if (v === null) return null;
  if (typeof v === "bigint") return v > MAX_SAFE || v < -MAX_SAFE ? fail("out-of-range", "this carrier takes no integer beyond 2^53-1") : Number(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) fail("unsupported-value", "not a finite number");
    if (Number.isInteger(v) && !Number.isSafeInteger(v)) fail("out-of-range", "integer beyond 2^53-1");
    return v;
  }
  if (typeof v === "string") {
    utf8Length(asString(v));
    return v;
  }
  return asBytes(v);
}
