import type { CodecRegistry, Column, Decoder } from "../../platform/contracts/index.ts";

const text: Decoder = (b, s, e) => b.toString("utf8", s, e);
const number: Decoder = (b, s, e) => Number(b.toString("latin1", s, e));
/** Text-format decoders by type OID. Anything not listed comes back as its text. */
const BY_OID: Record<number, Decoder> = {
  16: (b, s) => b[s] === 0x74, // bool
  17: (b, s, e) => Uint8Array.from(Buffer.from(b.toString("latin1", s + 2, e), "hex")), // bytea, hex output format
  20: (b, s, e) => BigInt(b.toString("latin1", s, e)), // int8 -> bigint
  21: number,
  23: number,
  700: number,
  701: number,
};

export const pgCodecs: CodecRegistry = {
  decoder: (c: Column): Decoder => BY_OID[c.type as number] ?? text,
};
