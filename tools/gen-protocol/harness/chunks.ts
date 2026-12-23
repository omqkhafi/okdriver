// The FS-13 cells: the two recorded streams, in 16 KB chunks and in chunks of 1 to 127 bytes.
import { readFileSync } from "node:fs";
import type { RowMode } from "../../../src/platform/contracts/index.ts";

export function recorded(name: "data" | "mixed"): { stream: Buffer; modes: RowMode[] } {
  const at = (ext: string) => new URL(`../fixtures/${name}.${ext}`, import.meta.url);
  return { stream: readFileSync(at("bin")), modes: (JSON.parse(readFileSync(at("json"), "utf8")) as { modes: RowMode[] }).modes };
}

export function fixed(stream: Buffer, size: number): Buffer[] {
  const out: Buffer[] = [];
  for (let o = 0; o < stream.length; o += size) out.push(stream.subarray(o, o + size));
  return out;
}

/** 1 to `max` bytes, from a seeded generator (mulberry32). */
export function small(stream: Buffer, seed = 1, max = 127): Buffer[] {
  let a = seed;
  const random = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out: Buffer[] = [];
  for (let o = 0; o < stream.length; ) {
    const n = 1 + Math.floor(random() * max);
    out.push(stream.subarray(o, o + n));
    o += n;
  }
  return out;
}
