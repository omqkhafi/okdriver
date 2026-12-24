// Turns the bytes of real connections into a trace: one canonical line for each message (ADR 079,
// spec/wire-trace.schema.json). Every field is written only as far as rules.ts says, so nothing here
// looks for a secret. Of a stream it holds the message being read, up to `HELD_BYTES`, and nothing else.
import type { Bytes, TransportFactory } from "../../platform/contracts/index.ts";
import { Malformed, textOf, type Entry, type Raw, type Read, type Reader, type Shared } from "./body.ts";
import { Framer, type Link, type Protocol } from "./framing.ts";
import { MysqlReader } from "./mysql.ts";
import { PostgresReader } from "./postgres.ts";
import { isCode, isSeverity, isTag, isTxState, RULES, type Disposition, type Rules } from "./rules.ts";

export const TRACE_FORMAT = "okdriver-wire-trace/1";
/** Of one message, in one direction of one connection. A longer one is written as its name and length. */
export const HELD_BYTES = 64 * 1024;
/** No message of either protocol is this long here: four bytes of text read as a length are longer. */
const MAX_MESSAGE = 1 << 28;
/** PostgreSQL's own bound on a startup packet. */
const MAX_STARTUP = 10_000;
/** A kept value longer than this is masked. */
const MAX_VALUE = 4096;
const MAX_SETTING = 256;
/** Messages that come by the thousand: a run of them that differ only in length is one line. */
const ROWS = new Set(["DataRow", "Row", "BinaryRow", "CopyData"]);

export interface RecorderOptions {
  readonly protocol: Protocol;
  /** Default: `postgres`, or `mysql` or `mariadb` as the greeting says. */
  readonly engine?: "postgres" | "mysql" | "mariadb";
  /**
   * Keep statement text, parameters and cells. Only for scripts whose data is made up: a password written
   * into a statement is kept with it. Credentials of the connection are never kept.
   */
  readonly values?: boolean;
  /** Where the bytes come from: a transport counts writes, a proxy counts the chunks it read. */
  readonly source?: "transport" | "proxy";
  /** Past this many lines, messages are only counted. Default 100,000. */
  readonly maxLines?: number;
  /** For the tests that plant a defect in a copy of them. */
  readonly rules?: Rules;
}

/** One connection's two streams. */
export interface Tap {
  /** Bytes from the client: one call for each write. */
  client(chunk: Uint8Array): void;
  /** Bytes from the server: valid only during the call. */
  server(chunk: Uint8Array): void;
}

type Line = Record<string, unknown>;

class Stream {
  readonly framer: Framer;
  private bytes = new Uint8Array(64);
  have = 0;

  readonly up: boolean;

  constructor(protocol: Protocol, up: boolean, link: Link) {
    this.up = up;
    this.framer = new Framer(protocol, up ? "up" : "down", link);
  }

  /** The message's first `HELD_BYTES` bytes are kept, copied: the chunk is the caller's. */
  hold(chunk: Uint8Array, from: number, count: number): void {
    const keep = Math.min(count, HELD_BYTES - this.have);
    if (keep <= 0) return;
    if (this.have + keep > this.bytes.length) {
      const larger = new Uint8Array(Math.min(HELD_BYTES, Math.max(this.bytes.length * 2, this.have + keep)));
      larger.set(this.bytes.subarray(0, this.have));
      this.bytes = larger;
    }
    this.bytes.set(chunk.subarray(from, from + keep), this.have);
    this.have += keep;
  }

  get held(): Uint8Array {
    return this.bytes.subarray(0, this.have);
  }
}

interface Connection {
  readonly index: number;
  readonly reader: Reader;
  readonly up: Stream;
  readonly down: Stream;
  readonly lines: Line[];
  /** Writes not yet put on a line. */
  writes: number;
  /** Nothing more is read. */
  over: boolean;
}

export class Recorder {
  private readonly connections: Connection[] = [];
  private readonly marks: string[] = [];
  private readonly shared: Shared = { version: undefined, mariadb: false, backends: new Map() };
  private readonly rules: Rules;
  private lines = 0;

  private readonly options: RecorderOptions;

  constructor(options: RecorderOptions) {
    this.options = options;
    this.rules = options.rules ?? RULES;
  }

  /** A new connection, numbered in the order asked for. */
  connection(): Tap {
    const index = this.connections.length;
    const { protocol } = this.options;
    const link: Link = { bare: false };
    const connection: Connection = {
      index,
      reader: protocol === "postgres" ? new PostgresReader(this.shared, index) : new MysqlReader(this.shared, index),
      up: new Stream(protocol, true, link),
      down: new Stream(protocol, false, link),
      lines: this.marks.map((mark) => ({ c: index, mark })),
      writes: 0,
      over: false,
    };
    this.connections.push(connection);
    return {
      client: (chunk) => {
        if (connection.over || chunk.length === 0) return;
        connection.writes++;
        this.feed(connection, connection.up, chunk);
      },
      server: (chunk) => this.feed(connection, connection.down, chunk),
    };
  }

  /** `inner`, with every byte of every connection also recorded. The driver sees the same transport. */
  wrap(inner: TransportFactory): TransportFactory {
    return () => {
      const transport = inner();
      let tap: Tap | undefined;
      return {
        alloc: (n: number): Bytes => transport.alloc(n),
        byteLength: (text) => transport.byteLength(text),
        sending: () => transport.sending?.() === true,
        close: () => transport.close(),
        write: (chunk) => {
          tap?.client(chunk);
          transport.write(chunk);
        },
        open: (endpoint, events, signal) => {
          tap = this.connection();
          const { server } = tap;
          return transport.open(
            endpoint,
            {
              data: (b, s, e) => {
                server(b.subarray(s, e));
                events.data(b, s, e);
              },
              end: (error) => events.end(error),
            },
            signal,
          );
        },
      };
    };
  }

  /** A named place in the trace, for `count`. */
  mark(name: string): void {
    if (!/^[A-Za-z0-9][A-Za-z0-9 ._:-]{0,63}$/.test(name)) throw new Error("a mark is 1 to 64 letters, digits, spaces and . _ : -");
    this.marks.push(name);
    for (const connection of this.connections) connection.lines.push({ c: connection.index, mark: name });
  }

  /** The recording so far: the header, then each connection's lines, the connections in the order opened. */
  trace(): string {
    const { protocol, values, source, engine } = this.options;
    const version = this.shared.version;
    const header = {
      format: TRACE_FORMAT,
      engine: engine ?? (protocol === "postgres" ? "postgres" : this.shared.mariadb ? "mariadb" : "mysql"),
      server: version === undefined ? "unknown" : /^[0-9][0-9A-Za-z .+~:()_-]{0,127}$/.test(version) ? version : "*",
      runtime: runtime(),
      source: source ?? "transport",
      masked: ["credentials", ...(values === true ? [] : ["parameters", "cells", "statements"]), "server-text", "names", "session-parameters"],
      kept: values === true ? ["statements", "values"] : [],
    };
    const out = [JSON.stringify(header)];
    for (const connection of this.connections) {
      for (const line of connection.lines) out.push(JSON.stringify(line));
      if (connection.over) continue;
      // A message that did not end: its direction and name, and none of its bytes.
      for (const stream of [connection.up, connection.down]) {
        if (stream.have === 0) continue;
        const type = stream.framer.length !== undefined ? stream.framer.type : String.fromCharCode(stream.held[0]!);
        const name = connection.reader.cutName(stream.up, this.options.protocol === "postgres" && stream.up && stream.held[0] === 0 ? "startup" : type);
        out.push(JSON.stringify({ c: connection.index, d: stream.up ? ">" : "<", m: name, cut: 1, ...(stream.up && connection.writes > 0 ? { w: connection.writes } : {}) }));
      }
    }
    return `${out.join("\n")}\n`;
  }

  private feed(connection: Connection, stream: Stream, chunk: Uint8Array): void {
    try {
      const framer = stream.framer;
      for (let i = 0; i < chunk.length && !connection.over; ) {
        let message: ReturnType<Framer["push"]>;
        if (framer.length === undefined) {
          // A TLS record where a startup packet belongs: PostgreSQL's direct TLS.
          if (this.options.protocol === "postgres" && stream.up && framer.index === 0 && stream.have === 0 && chunk[i] === 0x16) return this.lost(connection, stream.up, "encrypted");
          stream.hold(chunk, i, 1);
          message = framer.push(chunk[i]!);
          i++;
        } else {
          const count = Math.min(framer.remaining!, chunk.length - i);
          stream.hold(chunk, i, count);
          message = framer.skip(count);
          i += count;
        }
        const length = message?.length ?? framer.length;
        if (length !== undefined && (framer.bad || length > MAX_MESSAGE || (framer.type === "startup" && length > MAX_STARTUP))) return this.lost(connection, stream.up, "malformed");
        if (message !== undefined) this.complete(connection, stream, message.type, message.length);
      }
    } catch (error) {
      // Its own fault or the stream's: either way nothing of the error is written, which could quote a byte.
      this.lost(connection, stream.up, error instanceof Malformed ? error.reason : "recorder");
    }
  }

  private complete(connection: Connection, stream: Stream, type: string, length: number): void {
    const bytes = stream.held;
    const whole = length <= HELD_BYTES;
    const { reader } = connection;
    const read = stream.up ? reader.client(bytes, length, whole, type) : reader.server(bytes, length, whole, type);
    const line = this.line(connection.index, stream.up, read);
    if (!whole) line.unread = 1;
    if (read.sized) line.len = length;
    if (stream.up && connection.writes > 0) {
      line.w = connection.writes;
      connection.writes = 0;
    }
    stream.have = 0;
    this.add(connection, line);
    if (read.ends !== undefined) this.lost(connection, stream.up, read.ends);
  }

  private lost(connection: Connection, up: boolean, reason: string): void {
    if (connection.over) return;
    connection.over = true;
    connection.up.have = connection.down.have = 0;
    connection.lines.push({ c: connection.index, d: up ? ">" : "<", lost: reason });
  }

  private add(connection: Connection, line: Line): void {
    const last = connection.lines.at(-1);
    const full = this.lines >= (this.options.maxLines ?? 100_000);
    if (full) {
      // Only counted: how many, how long and how often the client wrote.
      line = { c: line.c, d: line.d, m: "overflow", ...(line.len === undefined ? {} : { len: line.len }), ...(line.w === undefined ? {} : { w: line.w }) };
    }
    if (last !== undefined && last.d === line.d && last.m === line.m && (full ? line.m === "overflow" : ROWS.has(line.m as string)) && alike(last, line)) {
      const n = ((last.n as number) ?? 1) + 1;
      const sum = (key: "len" | "w") => (last[key] === undefined && line[key] === undefined ? undefined : ((last[key] as number) ?? 0) + ((line[key] as number) ?? 0));
      const len = sum("len");
      const w = sum("w");
      delete last.n;
      delete last.len;
      delete last.w;
      Object.assign(last, { n }, len === undefined ? {} : { len }, w === undefined ? {} : { w });
      return;
    }
    this.lines++;
    connection.lines.push(line);
  }

  private line(c: number, up: boolean, read: Read): Line {
    const line: Line = { c, d: up ? ">" : "<", m: read.name };
    const rule = read.rule ?? read.name;
    for (const [field, value] of read.fields) {
      const written = this.field(`${rule}.${field}`, value, read.fields);
      if (written !== undefined) line[field] = written;
    }
    return line;
  }

  /** One field as its rule says; undefined where it is not written. */
  private field(key: string, value: Raw, siblings: Entry): unknown {
    if (Array.isArray(value) && value.length > 0 && isEntry(value[0])) {
      return (value as Entry[]).map((entry) => {
        const out: Line = {};
        for (const [field, inner] of entry) {
          const written = this.field(`${key}.${field}`, inner, entry);
          if (written !== undefined) out[field] = written;
        }
        return out;
      });
    }
    const how = this.rules.fields[key];
    if (how === undefined || how === "drop") return undefined;
    if (Array.isArray(value)) return (value as readonly Raw[]).map((each) => this.one(how, each, siblings));
    return this.one(how, value as number | string | Uint8Array | null, siblings);
  }

  private one(how: Disposition, value: Raw, siblings: Entry): unknown {
    if (value === null) return null;
    const bytes = value instanceof Uint8Array ? value : undefined;
    switch (how) {
      case "keep":
        return bytes === undefined ? value : lossy.decode(bytes);
      case "value":
      case "statement":
        if (this.options.values !== true || (how === "value" && bytes !== undefined && bytes.length > MAX_VALUE)) return "*";
        return kept(bytes ?? new TextEncoder().encode(String(value)));
      case "mask":
        return bytes?.length === 0 ? "" : "*";
      case "code":
      case "severity":
      case "tag":
      case "tx-state":
      case "parameter": {
        const text = bytes === undefined ? String(value) : textOf(bytes);
        const known = { code: isCode, severity: isSeverity, tag: isTag, "tx-state": isTxState, parameter: (name: string) => this.rules.parameters.has(name) }[how];
        return text !== undefined && known(text) ? text : "*";
      }
      case "setting": {
        const named = siblings.find(([field]) => field === "name")?.[1];
        const name = named instanceof Uint8Array ? textOf(named) : undefined;
        const text = bytes === undefined ? undefined : textOf(bytes);
        if (text === "") return "";
        return name !== undefined && this.rules.settings.has(name) && text !== undefined && text.length <= MAX_SETTING && !/\p{Cc}/u.test(text) ? text : "*";
      }
      default:
        return undefined;
    }
  }
}

const lossy = new TextDecoder();

/** A kept value: as text where it is text without control characters, else as hex. */
function kept(bytes: Uint8Array): { v: string } | { x: string } {
  const text = textOf(bytes);
  if (text !== undefined && !/[\p{Cc}]/u.test(text)) return { v: text };
  return { x: Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("") };
}

const isEntry = (value: unknown): boolean => Array.isArray(value) && Array.isArray(value[0]);

/** Two lines that differ at most in how many, how long and how often. */
function alike(a: Line, b: Line): boolean {
  const rest = (line: Line) => JSON.stringify(line, (key, value: unknown) => (key === "n" || key === "len" || key === "w" ? undefined : value));
  // A line of the login, without a length, is never added to one with a length: `count` tells them apart.
  return (a.len === undefined) === (b.len === undefined) && rest(a) === rest(b);
}

function runtime(): string {
  const host = globalThis as { Bun?: { version: string }; process?: { versions?: { node?: string } } };
  if (host.Bun !== undefined) return `bun ${host.Bun.version.split(".")[0]}`;
  const node = host.process?.versions?.node;
  return node === undefined ? "unknown" : `node ${node.split(".")[0]}`;
}
