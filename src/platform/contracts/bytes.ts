// Bytes as a transport hands them out and takes them back. The platform and the engines use no runtime
// global: the buffer type and its allocator come from the transport (ADR 065 decision 3).

import type { CodecFailure } from "./errors.ts";

/** A byte array that can also read and write strings in place, as a Node or Bun `Buffer` does. */
export interface Bytes extends Uint8Array {
  toString(encoding?: "utf8" | "latin1" | "hex", start?: number, end?: number): string;
  write(text: string, offset?: number, encoding?: "utf8" | "latin1"): number;
  subarray(start?: number, end?: number): Bytes;
}

/** What a zero-terminated string cannot hold. */
export const holdsNul = (text: string): boolean => text.includes("\0");

/**
 * The one way a zero-terminated string gets on the wire (ADR 081). Writes `text` and its terminator at `o`
 * and returns the position behind them; `byteLength(text) + 1` bytes are needed. A NUL inside `text` would
 * end the field early and make its rest the next one: it is refused, by the name of the field and never by
 * its value, and the caller sends nothing.
 */
export function writeZeroTerminated(out: Bytes, o: number, text: string, field: string): number {
  if (holdsNul(text)) throw { kind: "codec", direction: "encode", reason: `${field} holds a NUL character` } satisfies CodecFailure;
  o += out.write(text, o);
  out[o] = 0;
  return o + 1;
}

export interface ByteAllocator {
  /**
   * `size` bytes, not zeroed. The caller writes every one of them before any is sent (ADR 059).
   */
  alloc(size: number): Bytes;
  byteLength(text: string): number;
}
