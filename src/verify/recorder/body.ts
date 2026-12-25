// Reading the body of one message, and what a reader makes of it. A read past the end, or a message that
// does not fit its own structure, is `Malformed`: the recorder then writes nothing of it (ADR 079).

export class Malformed extends Error {
  readonly reason: "malformed" | "out-of-sequence" | "encrypted" | "compressed";

  constructor(reason: Malformed["reason"] = "malformed") {
    // Fixed text: an error of the recorder never quotes a byte of the stream.
    super(`the stream cannot be followed: ${reason}`);
    this.reason = reason;
  }
}

export class Body {
  at = 0;

  private readonly bytes: Uint8Array;
  private readonly end: number;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.end = bytes.length;
  }

  get left(): number {
    return this.end - this.at;
  }

  take(count: number): Uint8Array {
    if (count < 0 || count > this.left) throw new Malformed();
    this.at += count;
    return this.bytes.subarray(this.at - count, this.at);
  }

  u8(): number {
    return this.take(1)[0]!;
  }
  /** Big-endian: PostgreSQL. */
  u16(): number {
    const b = this.take(2);
    return (b[0]! << 8) | b[1]!;
  }
  i16(): number {
    return (this.u16() << 16) >> 16;
  }
  u32(): number {
    const b = this.take(4);
    return ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
  }
  i32(): number {
    return this.u32() | 0;
  }
  /** Little-endian: the MySQL family. */
  le(count: number): number {
    const b = this.take(count);
    let value = 0;
    for (let i = count - 1; i >= 0; i--) value = value * 256 + b[i]!;
    return value;
  }
  /** A MySQL length-encoded integer. */
  lenenc(): number {
    const first = this.u8();
    if (first < 0xfb) return first;
    if (first === 0xfc) return this.le(2);
    if (first === 0xfd) return this.le(3);
    if (first === 0xfe) return this.le(8);
    throw new Malformed();
  }
  lenencBytes(): Uint8Array {
    return this.take(this.lenenc());
  }
  /** Up to a zero byte, which is consumed. */
  cstring(): Uint8Array {
    const zero = this.bytes.indexOf(0, this.at);
    if (zero < 0 || zero >= this.end) throw new Malformed();
    const out = this.bytes.subarray(this.at, zero);
    this.at = zero + 1;
    return out;
  }
  rest(): Uint8Array {
    return this.take(this.left);
  }
  done(): void {
    if (this.left !== 0) throw new Malformed();
  }
}

/** A field as read. Bytes are the message's own and are valid only while it is read. */
export type Raw = number | string | Uint8Array | null | readonly Raw[] | Entry[];
/** One member of a list of records, such as a column: field names and values. */
export type Entry = readonly (readonly [field: string, value: Raw])[];

export interface Read {
  readonly name: string;
  readonly fields: [field: string, value: Raw][];
  /** False: the length is not written. The authentication exchange, whose lengths hint at a credential. */
  sized: boolean;
  /** The message's name in the rules, where it differs from the one written. */
  rule?: string;
  /** Nothing behind this message can be read. */
  ends?: "compressed" | "encrypted";
}

export const read = (name: string, sized = true): Read => ({ name, fields: [], sized });

const utf8 = new TextDecoder("utf-8", { fatal: true });
/** The text of bytes the reader itself compares or looks up; undefined where they are no UTF-8. */
export function textOf(bytes: Uint8Array): string | undefined {
  try {
    return utf8.decode(bytes);
  } catch {
    return undefined;
  }
}

/** Placeholders for what differs between equal runs, or names what a caller chose: `<stmt1>`, `<stmt2>`. */
export class Handles {
  private readonly seen = new Map<string, string>();

  private readonly kind: string;

  constructor(kind: string) {
    this.kind = kind;
  }

  of(key: string | number): string {
    let name = this.seen.get(String(key));
    if (name !== undefined) return name;
    // Bounded: past it, the placeholders are no longer told apart.
    if (this.seen.size >= 1000) return `<${this.kind}+>`;
    name = `<${this.kind}${this.seen.size + 1}>`;
    this.seen.set(String(key), name);
    return name;
  }
}

/** What the readers of one recording share across connections. */
export interface Shared {
  /** The server's version as it named it, the first time. */
  version: string | undefined;
  /** MySQL family: the greeting said MariaDB. */
  mariadb: boolean;
  /** PostgreSQL: the placeholder of the backend a process id names. */
  readonly backends: Map<number, string>;
}

/** The reader of one connection: the protocol's state, and one message at a time. */
export interface Reader {
  client(body: Uint8Array, length: number, whole: boolean, type: string): Read;
  server(body: Uint8Array, length: number, whole: boolean, type: string): Read;
  /** The name of a message of which only the header came. */
  cutName(up: boolean, type: string): string;
}
