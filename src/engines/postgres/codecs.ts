// Text-format decoders by type OID, read in place (FS-01c rule 2). The full type contract is
// spec/postgres/types; this skeleton reads the types its tests use and hands the rest back as text.
import type { CodecRegistry, Decoder, Field } from "../../platform/contracts/index.ts";

const text: Decoder = (b, s, e) => b.toString("utf8", s, e);
const number: Decoder = (b, s, e) => Number(b.toString("latin1", s, e));
const bigint: Decoder = (b, s, e) => BigInt(b.toString("latin1", s, e));
/** An empty cell has no first byte: what stands there is the next value's. */
const boolean: Decoder = (b, s, e) => {
  if (e === s) throw new Error("a boolean has no bytes");
  return b[s] === 0x74;
};
/** `bytea_output = hex`; anything else is refused rather than guessed (ADR 063). */
const bytea: Decoder = (b, s, e) => {
  if (e - s < 2 || b[s] !== 0x5c || b[s + 1] !== 0x78) throw new Error("bytea is not in hex form");
  const out = new Uint8Array((e - s - 2) / 2);
  const hex = b.toString("latin1", s + 2, e);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
};

const BY_OID: Record<number, Decoder> = { 16: boolean, 17: bytea, 20: bigint, 21: number, 23: number, 700: number, 701: number };

export const codecs: CodecRegistry = {
  decoder: (field: Field): Decoder => BY_OID[field.typeId as number] ?? text,
};
