// Bytes as a transport hands them out and takes them back. The platform and the engines use no runtime
// global: the buffer type and its allocator come from the transport (ADR 065 decision 3).

/** A byte array that can also read and write strings in place, as a Node or Bun `Buffer` does. */
export interface Bytes extends Uint8Array {
  toString(encoding?: "utf8" | "latin1" | "hex", start?: number, end?: number): string;
  write(text: string, offset?: number, encoding?: "utf8" | "latin1"): number;
  subarray(start?: number, end?: number): Bytes;
}

export interface ByteAllocator {
  /**
   * `size` bytes, not zeroed. The caller writes every one of them before any is sent (ADR 059).
   */
  alloc(size: number): Bytes;
  byteLength(text: string): number;
}
