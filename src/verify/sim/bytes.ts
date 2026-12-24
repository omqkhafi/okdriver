// The driver's buffer type without a runtime's `Buffer`, so that one run is the same on every runtime.
import type { ByteAllocator, Bytes } from "../../platform/contracts/index.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

export class SimBytes extends Uint8Array {
  override toString(encoding: "utf8" | "latin1" | "hex" = "utf8", start = 0, end = this.length): string {
    const view = super.subarray(start, end);
    if (encoding === "utf8") return decoder.decode(view);
    let out = "";
    for (const byte of view) out += encoding === "hex" ? HEX[byte]! : String.fromCharCode(byte);
    return out;
  }

  write(text: string, offset = 0, encoding: "utf8" | "latin1" = "utf8"): number {
    if (encoding === "latin1") {
      const n = Math.min(text.length, this.length - offset);
      for (let i = 0; i < n; i++) this[offset + i] = text.charCodeAt(i);
      return n;
    }
    return encoder.encodeInto(text, super.subarray(offset)).written;
  }

  override subarray(start?: number, end?: number): SimBytes {
    return super.subarray(start, end) as SimBytes;
  }
}

export const allocator: ByteAllocator = {
  alloc: (size: number): Bytes => new SimBytes(size),
  byteLength: (text: string): number => encoder.encode(text).length,
};

export const utf8 = (text: string): Uint8Array => encoder.encode(text);
export const text = (bytes: Uint8Array, start = 0, end = bytes.length): string => decoder.decode(bytes.subarray(start, end));

/** The parts, one behind the other. */
export function join(parts: readonly (Uint8Array | readonly number[])[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
