// The types of a message table (spec/protocol/message-table.schema.json) and the selection of one
// engine and protocol version from it. Forks and versions are resolved here, at generation time.

export type FieldType = "u8" | "u16" | "u32" | "i16" | "i32" | "lenenc" | "cstring" | "bytes" | "nbytes" | "lenenc-bytes" | "lenenc-nullable" | "repeat" | "zero-list";

export interface Condition {
  readonly field?: string;
  readonly equals?: number;
  readonly anyOf?: readonly number[];
  readonly capability?: number;
  /** Present if the next byte is this one. */
  readonly next?: number;
}

export interface Field {
  readonly name: string;
  readonly type: FieldType;
  readonly value?: number;
  /** The bounds of an integer the server sends, both included. */
  readonly min?: number;
  readonly max?: number;
  /** The integer is a length: at least that many bytes of the message follow it. */
  readonly spans?: boolean;
  /** `context:x`: equal to a number from an earlier message. */
  readonly same?: string;
  readonly size?: number | string;
  readonly count?: string;
  readonly of?: readonly Field[];
  readonly when?: Condition;
  /** The message may end before this field. */
  readonly optional?: boolean;
  readonly engines?: readonly string[];
  readonly since?: string;
  readonly until?: string;
}

export interface Message {
  readonly name: string;
  readonly direction: "backend" | "frontend";
  /** Absent: the message has no tag byte. */
  readonly tag?: string;
  readonly engines?: readonly string[];
  readonly since?: string;
  readonly until?: string;
  /** Nothing stands behind the last field. Any other message may carry more bytes at its end. */
  readonly closed?: boolean;
  readonly fields: readonly Field[];
}

export interface Table {
  readonly format: "okdriver-protocol/1";
  readonly family: "postgres" | "mysql-family";
  readonly engines: readonly string[];
  readonly versions: readonly string[];
  readonly byteOrder: "big" | "little";
  readonly framing: "tagged-int32" | "int24-sequence";
  readonly messages: readonly Message[];
}

export interface Selection {
  readonly engine: string;
  readonly version: string;
}

/** Versions are ordered as the table lists them. */
function has(table: Table, item: { engines?: readonly string[]; since?: string; until?: string }, at: Selection): boolean {
  const i = table.versions.indexOf(at.version);
  return (item.engines?.includes(at.engine) ?? true) && (item.since === undefined || i >= table.versions.indexOf(item.since)) && (item.until === undefined || i <= table.versions.indexOf(item.until));
}

export function select(table: Table, at: Selection): Message[] {
  if (!table.engines.includes(at.engine) || !table.versions.includes(at.version)) throw new Error(`${table.family} has no ${at.engine} ${at.version}`);
  const fields = (list: readonly Field[]): Field[] => list.filter((f) => has(table, f, at)).map((f) => (f.of === undefined ? f : { ...f, of: fields(f.of) }));
  return table.messages.filter((m) => has(table, m, at)).map((m) => ({ ...m, fields: fields(m.fields) }));
}
