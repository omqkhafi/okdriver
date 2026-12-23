import type { Bytes } from "./bytes.ts";

/** What a caller may bind. A 64-bit integer is a bigint. */
export type Param = bigint | number | string | boolean | null | Uint8Array;

/** ADR 017, with the raw-cell mode of ADR 057. `object` is the default. */
export type RowMode = "object" | "array" | "raw";

/** A cell of a raw row: the server's text, or a copy of its bytes for a binary column. */
export type RawCell = string | Uint8Array | null;

export interface Field {
  readonly name: string;
  /** The engine's type id: a PostgreSQL OID, a MySQL column type, a declared type name. */
  readonly typeId: number | string;
  readonly format: "text" | "binary";
  readonly flags: number;
}

export interface Result {
  readonly fields: readonly Field[];
  /** Plain objects, arrays or raw-cell arrays, by the row mode of the call. */
  readonly rows: unknown[];
  readonly affectedRows: number | null;
}

/** Reads one value in place: no slice of the receive buffer is made. */
export type Decoder = (buf: Bytes, start: number, end: number) => unknown;

export interface CodecRegistry {
  decoder(field: Field): Decoder;
}
