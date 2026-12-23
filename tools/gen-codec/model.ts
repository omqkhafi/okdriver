// The part of a type file of the right shape that the checker and the generator read.
export type Engine = "postgres" | "mysql" | "mariadb" | "sqlite";
export type Tagged = null | { [tag: string]: unknown };

export interface Vector {
  name: string;
  expect: Tagged;
  wire?: string;
  /** MySQL and MariaDB: the value bytes of a text-protocol row, for a binary-listed type. */
  textWire?: string;
  sql?: string;
  input?: Tagged;
  decimals?: number;
  optIn?: { [name: string]: Tagged };
}
export interface EncodeVector {
  name: string;
  value: Tagged;
  wire?: string;
  result?: Tagged;
  error?: string;
}
export interface TypeEntry {
  name: string;
  typeId: number | string;
  /** MySQL and MariaDB: the type code a parameter is bound with, where it is not `typeId`. */
  parameterTypeId?: number;
  format: "text" | "binary" | "value";
  kind: "scalar" | "array" | "range";
  element?: string;
  decode?: string;
  encode?: string;
  output: string;
  raw: "string" | "bytes";
  decimals?: true;
  requiresBinaryProtocol?: true;
  declared?: string[];
  verification?: string;
  sources: string[];
  textDecode?: string;
  optIns?: { name: string; decode: string; textDecode?: string; output: string }[];
  vectors: Vector[];
  encodeVectors?: EncodeVector[];
}
export interface Column {
  name: string;
  type: string;
  optIn?: string;
  decimals?: number;
}
export interface TypeFile {
  format: string;
  engine: Engine;
  session: { setting: string; value: string; reason: string; sources: string[]; task?: string }[];
  rawCell: { typeId: string; format: string; sources: string[] };
  rules: { id: string; statement: string; sources: string[] }[];
  types: TypeEntry[];
  shapes: { name: string; columns: Column[] }[];
}

export const ENGINES: readonly Engine[] = ["postgres", "mysql", "mariadb", "sqlite"];
