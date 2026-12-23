// Helpers shared by every generated codec. The generator copies this file, without its `export`
// keywords being changed, into each generated codec.ts, so a generated module imports nothing.

export type CodecCode = "invalid-length" | "malformed" | "out-of-range" | "unsupported-value" | "buffer-too-small";

/** The only error a codec raises. Its message never carries the value (ADR 059). */
export class CodecError extends Error {
  readonly code: CodecCode;
  constructor(code: CodecCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = "CodecError";
    this.code = code;
  }
}

export function fail(code: CodecCode, detail: string): never {
  throw new CodecError(code, detail);
}

export function need(s: number, e: number, n: number): void {
  if (e - s !== n) fail("invalid-length", `expected ${n} bytes`);
}

// One scratch buffer for every 8-byte read and write, so that reading an int64 or a double
// allocates nothing but the result (FS-01c).
export const scratch = new ArrayBuffer(8);
export const scratch8 = new Uint8Array(scratch);
export const scratchView = new DataView(scratch);

export function load8(b: Uint8Array, s: number): DataView {
  for (let i = 0; i < 8; i++) scratch8[i] = b[s + i]!;
  return scratchView;
}

const fatalUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const latin1Slice = (globalThis as { Buffer?: { prototype: { latin1Slice?: (this: Uint8Array, s: number, e: number) => string } } }).Buffer?.prototype.latin1Slice;

/** Strict UTF-8. ASCII on Node and Bun allocates only the string; other input also takes one view. */
export function utf8(b: Uint8Array, s: number, e: number): string {
  if (latin1Slice !== undefined) {
    let i = s;
    while (i < e && b[i]! < 0x80) i++;
    if (i === e) return latin1Slice.call(b, s, e);
  }
  try {
    return fatalUtf8.decode(b.subarray(s, e));
  } catch {
    return fail("malformed", "invalid UTF-8");
  }
}

/** A copy that does not keep the read buffer alive (`Buffer.prototype.slice` would be a view). */
export function copyBytes(b: Uint8Array, s: number, e: number): Uint8Array {
  const out = new Uint8Array(e - s);
  for (let i = s; i < e; i++) out[i - s] = b[i]!;
  return out;
}

/** ADR 059: the length check before the first byte is written. */
export function room(out: Uint8Array, at: number, n: number): void {
  if (!Number.isInteger(at) || at < 0 || n > out.length - at) fail("buffer-too-small", `needs ${n} bytes`);
}

export function writeAscii(text: string, out: Uint8Array, at: number): number {
  room(out, at, text.length);
  for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i);
  return at + text.length;
}

export function writeBytes(bytes: Uint8Array, out: Uint8Array, at: number): number {
  room(out, at, bytes.length);
  out.set(bytes, at);
  return at + bytes.length;
}

/** UTF-8 length of a string. A lone surrogate is refused: TextEncoder would replace it silently. */
export function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c < 0xd800 || c > 0xdfff) n += 3;
    else {
      const low = text.charCodeAt(i + 1);
      if (c > 0xdbff || !(low >= 0xdc00 && low <= 0xdfff)) fail("unsupported-value", "lone surrogate");
      n += 4;
      i++;
    }
  }
  return n;
}

const textEncoder = new TextEncoder();

/** `length` is `utf8Length(text)`, checked against the room left before anything is written. */
export function writeUtf8(text: string, length: number, out: Uint8Array, at: number): number {
  room(out, at, length);
  textEncoder.encodeInto(text, out.subarray(at, at + length));
  return at + length;
}

export function asString(v: unknown): string {
  return typeof v === "string" ? v : fail("unsupported-value", "expected a string");
}

export function asBytes(v: unknown): Uint8Array {
  return v instanceof Uint8Array ? v : fail("unsupported-value", "expected a Uint8Array");
}

/** An integer in [min, max] as a bigint. An unsafe number is refused, never rounded. */
export function asInteger(v: unknown, min: bigint, max: bigint): bigint {
  let n: bigint;
  if (typeof v === "bigint") n = v;
  else if (typeof v === "number" && Number.isSafeInteger(v)) n = BigInt(v);
  else if (typeof v === "number") return fail("out-of-range", "not a safe integer; pass a bigint");
  else return fail("unsupported-value", "expected a number or a bigint");
  return n < min || n > max ? fail("out-of-range", "outside the column type") : n;
}

export const MAX_SAFE = 9007199254740991n;

export function toSafeNumber(v: bigint): number {
  return v > MAX_SAFE || v < -MAX_SAFE ? fail("out-of-range", "integer beyond 2^53-1") : Number(v);
}
