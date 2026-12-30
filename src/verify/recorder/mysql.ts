// MySQL-family packets, protocol 4.1, read for a recording (ADR 079). Its own reader, not the one of
// `src/engines`. A packet does not name itself: what it is follows from the command it answers, so this
// keeps the state of the conversation. Sequence numbers are checked: a stream that is not where it seems
// to be is given up, not read on.
import { Body, Handles, Malformed, read, textOf, type Entry, type Raw, type Read, type Reader, type Shared } from "./body.ts";

const encoder = new TextEncoder();

const CONNECT_WITH_DB = 0x8;
const LONG_PASSWORD = 0x1;
const COMPRESS = 0x20;
const PROTOCOL_41 = 0x200;
const SSL = 0x800;
const SECURE_CONNECTION = 0x8000;
const PLUGIN_AUTH = 0x80000;
const CONNECT_ATTRS = 0x100000;
const LENENC_AUTH = 0x200000;
const SESSION_TRACK = 0x800000;
const DEPRECATE_EOF = 0x1000000;
const OPTIONAL_METADATA = 0x2000000;
const ZSTD = 0x4000000;
const QUERY_ATTRIBUTES = 0x8000000;
// MariaDB's own, in the 4 bytes MySQL leaves empty.
const EXTENDED_TYPE_INFO = 0x8;
const CACHE_METADATA = 0x10;

const MORE_RESULTS = 0x0008;
const CURSOR_EXISTS = 0x0040;
const STATE_CHANGED = 0x4000;
/** A packet of this payload is continued by the next one. */
const CONTINUED = 0xffffff;

/** What a command is answered with. */
type Answer = "status" | "rows" | "prepare" | "fetch" | "fields" | "text" | "unknown" | "login";

interface Statement {
  params: number;
  /** Parameter types as last bound: a statement may be executed again without them. */
  paramTypes: number[];
  /** Column types of its result, for MariaDB, which may leave the columns out the next time. */
  columnTypes: number[];
}

interface Pending {
  readonly answer: Answer;
  /** Rows of this answer are in the binary form. */
  readonly binary: boolean;
  /** Undefined also for -1, the statement prepared last, which may not be answered yet. */
  readonly statement: Statement | undefined;
}

type Step =
  | { at: "head" }
  | { at: "columns"; left: number }
  | { at: "columns-eof" }
  | { at: "rows" }
  | { at: "prepared-params"; left: number; columns: number }
  | { at: "prepared-params-eof"; columns: number }
  | { at: "prepared-columns"; left: number }
  | { at: "prepared-columns-eof" }
  | { at: "infile" };

/**
 * The system variables among a session tracker's entries, in the order of their names, each in a place
 * that one of them had. MariaDB sends them in an order that differs from one server process to the next
 * (ADR 080), so the order says nothing and would make two equal conversations differ.
 */
function byName(entries: Entry[]): Entry[] {
  const isVariable = (entry: Entry): boolean => entry[0]![1] === 0;
  const nameOf = (entry: Entry): string => textOf(entry[1]![1] as Uint8Array) ?? "";
  const sorted = entries.filter(isVariable).sort((a, b) => (nameOf(a) < nameOf(b) ? -1 : nameOf(a) > nameOf(b) ? 1 : 0));
  let next = 0;
  return entries.map((entry) => (isVariable(entry) ? sorted[next++]! : entry));
}

export class MysqlReader implements Reader {
  private phase: "greeting" | "login" | "command" = "greeting";
  private serverFlags = 0;
  private serverExt = 0;
  private flags = 0;
  private ext = 0;
  private step: Step = { at: "head" };
  private readonly pending: Pending[] = [];
  /** The column types of the result being read. */
  private columnTypes: number[] = [];
  private readonly statements = new Map<number, Statement>();
  private readonly ids = new Handles("stmt");
  private lastPrepared: number | undefined;
  /** The sequence number the next packet of the login, or of the server's answer, carries. */
  private sequence = 0;
  private continuedUp = false;
  private continuedDown = false;

  private readonly shared: Shared;
  private readonly connection: number;

  constructor(shared: Shared, connection: number) {
    this.shared = shared;
    this.connection = connection;
  }

  cutName(up: boolean, _type: string): string {
    if (up) return this.phase === "command" ? "Packet" : "AuthResponse";
    return this.phase === "greeting" ? "Greeting" : "Packet";
  }

  private has(flag: number): boolean {
    return (this.flags & flag) !== 0;
  }

  client(bytes: Uint8Array, length: number, whole: boolean, _type: string): Read {
    const sequence = bytes[3]!;
    const continued = this.continuedUp;
    this.continuedUp = length - 4 === CONTINUED;
    const b = new Body(bytes);
    b.take(4);
    if (this.phase === "greeting") throw new Malformed("out-of-sequence");
    if (this.phase === "login") {
      this.expect(sequence);
      if (this.flags === 0) return this.handshake(b, length, whole);
      const out = read("AuthResponse", false);
      out.fields.push(["data", b.rest()]);
      return out;
    }
    if (this.step.at === "infile") {
      this.expect(sequence);
      if (length === 4) this.step = { at: "head" };
      const out = read("LocalData");
      out.fields.push(["data", b.rest()]);
      return out;
    }
    if (continued) return read("Packet");
    if (sequence !== 0 || length === 4) throw new Malformed("out-of-sequence");
    // A command while the answer to an unknown one is read: that answer has ended.
    if (this.pending[0]?.answer === "unknown") this.next();
    return this.command(b, whole);
  }

  private handshake(b: Body, length: number, whole: boolean): Read {
    if (!whole) throw new Malformed();
    const flags = b.le(4);
    if ((flags & PROTOCOL_41) === 0) throw new Malformed();
    const maxPacket = b.le(4);
    const charset = b.u8();
    b.take(19);
    const ext = b.le(4);
    // The server's flags bound what is in use: a client may ask for what was not offered.
    this.flags = (flags & this.serverFlags) >>> 0;
    this.ext = ext & this.serverExt;
    if (length === 36 && (flags & SSL) !== 0) {
      const out = read("SSLRequest", false);
      out.fields.push(["flags", flags]);
      return { ...out, ends: "encrypted" };
    }
    const out = read("HandshakeResponse41", false);
    const add = (field: string, value: Raw): void => void out.fields.push([field, value]);
    add("flags", flags);
    if (ext !== 0 && (this.serverFlags & LONG_PASSWORD) === 0) add("extFlags", ext);
    add("maxPacket", maxPacket);
    add("charset", charset);
    add("user", b.cstring());
    add("auth", this.has(LENENC_AUTH) ? b.lenencBytes() : this.has(SECURE_CONNECTION) ? b.take(b.u8()) : b.cstring());
    if ((flags & CONNECT_WITH_DB) !== 0 && b.left > 0) add("database", b.cstring());
    if ((flags & PLUGIN_AUTH) !== 0 && b.left > 0) add("plugin", b.cstring());
    if ((flags & CONNECT_ATTRS) !== 0 && b.left > 0) add("attributes", b.lenencBytes());
    // A connector may set a flag the server lacks and send its field all the same.
    if (b.left > 0) add("extra", b.rest());
    return out;
  }

  private command(b: Body, whole: boolean): Read {
    const code = b.u8();
    let answer: Answer | undefined = "status";
    let binary = false;
    let statement: Statement | undefined;
    let name: string;
    const fields: Read["fields"] = [];
    const add = (field: string, value: Raw): void => void fields.push([field, value]);
    /** False where the length follows from a connection id. */
    let sized = true;
    /** A statement id: MariaDB takes -1 for the one prepared last, before it is answered. */
    const id = (): number => {
      const value = b.le(4);
      add("id", value === 0xffffffff ? -1 : this.ids.of(value));
      statement = this.statements.get(value);
      return value;
    };
    const table: Readonly<Record<number, string>> = {
      0x01: "ComQuit", 0x02: "ComInitDb", 0x03: "ComQuery", 0x04: "ComFieldList", 0x09: "ComStatistics", 0x0c: "ComProcessKill", 0x0d: "ComDebug", 0x0e: "ComPing", 0x11: "ComChangeUser",
      0x16: "ComStmtPrepare", 0x17: "ComStmtExecute", 0x18: "ComStmtSendLongData", 0x19: "ComStmtClose", 0x1a: "ComStmtReset", 0x1b: "ComSetOption", 0x1c: "ComStmtFetch", 0x1f: "ComResetConnection", 0xfa: "ComStmtBulkExecute",
    };
    name = table[code] ?? "Command";
    if (!whole) {
      answer = code === 0x03 ? "rows" : code === 0x16 ? "prepare" : code === 0x17 || code === 0xfa ? "rows" : code === 0x18 ? undefined : "unknown";
      binary = code === 0x17 || code === 0xfa;
    } else
      switch (code) {
        case 0x01:
          answer = undefined;
          break;
        case 0x02:
          add("database", b.rest());
          break;
        case 0x03:
          if (this.has(QUERY_ATTRIBUTES)) {
            const count = b.lenenc();
            b.lenenc();
            if (count > 0) this.parameters(b, count, [], true, add, "attributeTypes", "attributes");
          }
          const sql = this.killed(b.rest());
          add("sql", sql.text);
          sized = sql.sized;
          answer = "rows";
          break;
        case 0x04:
          add("table", b.cstring());
          add("wildcard", b.rest());
          answer = "fields";
          break;
        case 0x09:
          answer = "text";
          break;
        case 0x0c:
          add("id", b.rest());
          break;
        case 0x0d:
        case 0x0e:
        case 0x1f:
          break;
        case 0x11:
          // Authentication again: nothing of it is read.
          add("data", b.rest());
          this.phase = "login";
          this.sequence = 1;
          this.pending.length = 0;
          answer = undefined;
          break;
        case 0x16:
          add("sql", b.rest());
          answer = "prepare";
          break;
        case 0x17: {
          const value = id();
          if (value === 0xffffffff) statement = undefined;
          const flags = b.u8();
          add("flags", flags);
          add("iterations", b.le(4));
          let count = statement?.params;
          // PARAMETER_COUNT_AVAILABLE, with query attributes.
          if (this.has(QUERY_ATTRIBUTES) && ((flags & 0x08) !== 0 || (count ?? 0) > 0)) count = b.lenenc();
          // Behind a prepare in the same flight, the count is not known yet.
          if (count === undefined) add("rest", b.rest());
          else if (count > 0) this.parameters(b, count, statement?.paramTypes ?? [], this.has(QUERY_ATTRIBUTES), add, "paramTypes", "values");
          answer = "rows";
          binary = true;
          break;
        }
        case 0x18:
          id();
          add("param", b.le(2));
          add("data", b.rest());
          answer = undefined;
          break;
        case 0x19: {
          const value = id();
          this.statements.delete(value);
          answer = undefined;
          break;
        }
        case 0x1a:
          id();
          break;
        case 0x1b:
          add("option", b.le(2));
          break;
        case 0x1c:
          id();
          add("rows", b.le(4));
          answer = "fetch";
          binary = true;
          break;
        case 0xfa:
          id();
          add("flags", b.le(2));
          add("rest", b.rest());
          answer = "rows";
          // MariaDB from 11.5 may answer with a result for each row, in the binary form.
          binary = true;
          break;
        default:
          add("code", code);
          add("data", b.rest());
          answer = "unknown";
      }
    if (whole) b.done();
    if (answer !== undefined) {
      this.pending.push({ answer, binary, statement });
      if (this.pending.length === 1) this.begin();
    }
    return { name, fields, sized: sized && name !== "ComChangeUser" };
  }

  /** Parameters as `COM_STMT_EXECUTE` and query attributes carry them. */
  private parameters(b: Body, count: number, last: number[], named: boolean, add: (field: string, value: Raw) => void, typesField: string, valuesField: string): void {
    if (count > 65535) throw new Malformed();
    const nulls = b.take(Math.ceil(count / 8));
    if (b.u8() === 1) {
      last.length = 0;
      for (let i = 0; i < count; i++) {
        last.push(b.le(2));
        // The attribute's name, which may be empty.
        if (named) b.lenencBytes();
      }
    }
    // Executed again without types, and the types were never seen.
    if (last.length !== count) return add("rest", b.rest());
    add(typesField, last.slice());
    const values: (Uint8Array | null)[] = [];
    for (let i = 0; i < count; i++) values.push(nulls[i >> 3]! & (1 << (i & 7)) ? null : this.binary(b, last[i]! & 0xff));
    add(valuesField, values);
  }

  /** One value in the binary form of its type. */
  private binary(b: Body, type: number): Uint8Array | null {
    switch (type) {
      case 0x06:
        return null;
      case 0x01:
        return b.take(1);
      case 0x02:
      case 0x0d:
        return b.take(2);
      case 0x03:
      case 0x04:
      case 0x09:
        return b.take(4);
      case 0x05:
      case 0x08:
        return b.take(8);
      case 0x07:
      case 0x0a:
      case 0x0b:
      case 0x0c:
      case 0x0e:
        return b.take(b.u8());
      default:
        return b.lenencBytes();
    }
  }

  server(bytes: Uint8Array, length: number, whole: boolean, _type: string): Read {
    const sequence = bytes[3]!;
    const first = length > 4 ? bytes[4]! : -1;
    const b = new Body(bytes);
    b.take(4);
    if (this.phase === "greeting") return this.greeting(b, sequence, whole);
    const continued = this.continuedDown;
    this.continuedDown = length - 4 === CONTINUED;
    if (this.phase === "login") return this.authentication(b, sequence, first, whole);
    const head = this.pending[0];
    if (head === undefined) {
      // A server may say why it closes, unasked.
      if (first === 0xff) return this.error(b, whole);
      throw new Malformed("out-of-sequence");
    }
    if (head.answer === "unknown") return read("Packet");
    this.expect(sequence);
    if (continued) return read("Packet");
    const step = this.step;
    switch (step.at) {
      case "columns":
      case "prepared-params":
      case "prepared-columns": {
        const out = this.column(b, whole);
        if (--step.left === 0) this.afterColumns(step);
        return out;
      }
      case "columns-eof": {
        const out = this.eof(b, length);
        if (out.status & CURSOR_EXISTS) this.next();
        else this.step = { at: "rows" };
        return out.read;
      }
      case "prepared-params-eof":
        this.preparedColumns(step.columns);
        return this.eof(b, length).read;
      case "prepared-columns-eof":
        this.next();
        return this.eof(b, length).read;
      case "rows":
        return this.row(b, length, first, whole, head);
      case "infile":
        this.step = { at: "head" };
        break;
    }
    return this.head(b, length, first, whole, head);
  }

  private head(b: Body, length: number, first: number, whole: boolean, head: Pending): Read {
    if (first === 0xff) {
      this.next();
      return this.error(b, whole);
    }
    if (head.answer === "text") {
      this.next();
      const out = read("Statistics");
      out.fields.push(["text", b.rest()]);
      return out;
    }
    if (head.answer === "fields") {
      if (first === 0xfe && length < 13) {
        this.next();
        return this.eof(b, length).read;
      }
      return this.column(b, whole, true);
    }
    if (head.answer === "fetch") return this.row(b, length, first, whole, head);
    if (head.answer === "prepare") {
      if (!whole || first !== 0) throw new Malformed();
      b.u8();
      const id = b.le(4);
      const columns = b.le(2);
      const params = b.le(2);
      // A reserved byte, then the warning count.
      if (b.left > 0) b.u8();
      const warnings = b.left > 0 ? b.le(2) : 0;
      // MySQL with optional metadata says here whether the definitions follow.
      const follows = b.left > 0 ? b.u8() === 1 : true;
      b.done();
      this.lastPrepared = id;
      this.statements.set(id, { params, paramTypes: [], columnTypes: [] });
      const out = read("PrepareOk");
      out.fields.push(["id", this.ids.of(id)], ["columns", columns], ["params", params], ["warnings", warnings]);
      this.columnTypes = [];
      if (params > 0 && follows) this.step = { at: "prepared-params", left: params, columns: follows ? columns : 0 };
      else this.preparedColumns(follows ? columns : 0);
      return out;
    }
    if (first === 0x00 || (first === 0xfe && head.answer === "status" && length >= 11)) return this.ok(b, whole, "Ok").read;
    if (first === 0xfe && head.answer === "status") {
      this.next();
      return this.eof(b, length).read;
    }
    if (head.answer !== "rows" || !whole) throw new Malformed();
    if (first === 0xfb) {
      b.u8();
      this.step = { at: "infile" };
      const out = read("LocalInfileRequest");
      out.fields.push(["file", b.rest()]);
      return out;
    }
    let follows = 1;
    if (this.has(OPTIONAL_METADATA)) follows = b.u8();
    const columns = b.lenenc();
    if ((this.ext & CACHE_METADATA) !== 0) follows = b.u8();
    b.done();
    // A count and no more: nothing is made from it, and each column is kept when its definition arrives.
    if (columns === 0 || !Number.isSafeInteger(columns)) throw new Malformed();
    const out = read("ColumnCount");
    out.fields.push(["columns", columns]);
    if (follows !== 1) out.fields.push(["metadata", follows]);
    if (follows === 1) {
      this.columnTypes = [];
      this.step = { at: "columns", left: columns };
    } else {
      this.columnTypes = this.of(head)?.columnTypes.slice() ?? [];
      if (this.columnTypes.length !== columns) this.columnTypes = [];
      this.step = this.has(DEPRECATE_EOF) ? { at: "rows" } : { at: "columns-eof" };
    }
    return out;
  }

  /** The statement an answer is of: by -1, the one prepared last, known by the time it is answered. */
  private of(head: Pending): Statement | undefined {
    return head.statement ?? (this.lastPrepared === undefined ? undefined : this.statements.get(this.lastPrepared));
  }

  private afterColumns(step: Step): void {
    const head = this.pending[0]!;
    const deprecated = this.has(DEPRECATE_EOF);
    if (step.at === "columns") {
      if (head.statement !== undefined) head.statement.columnTypes = this.columnTypes.slice();
      this.step = deprecated ? { at: "rows" } : { at: "columns-eof" };
    } else if (step.at === "prepared-params") {
      this.columnTypes = [];
      if (deprecated) this.preparedColumns(step.columns);
      else this.step = { at: "prepared-params-eof", columns: step.columns };
    } else {
      const statement = this.lastPrepared === undefined ? undefined : this.statements.get(this.lastPrepared);
      if (statement !== undefined) statement.columnTypes = this.columnTypes.slice();
      if (deprecated) this.next();
      else this.step = { at: "prepared-columns-eof" };
    }
  }

  private preparedColumns(columns: number): void {
    if (columns > 0) this.step = { at: "prepared-columns", left: columns };
    else this.next();
  }

  private row(b: Body, length: number, first: number, whole: boolean, head: Pending): Read {
    if (first === 0xfe && length - 4 < CONTINUED) {
      if (!this.has(DEPRECATE_EOF)) {
        const out = this.eof(b, length);
        if (out.status & MORE_RESULTS) this.step = { at: "head" };
        else this.next();
        return out.read;
      }
      return this.ok(b, whole, "EndOfRows").read;
    }
    if (first === 0xff) {
      this.next();
      return this.error(b, whole);
    }
    const out = read(head.binary ? "BinaryRow" : "Row");
    if (!whole) return out;
    const values: (Uint8Array | null)[] = [];
    // A statement executed behind its prepare in one flight: the columns are those just read.
    const types = this.columnTypes.length > 0 ? this.columnTypes : (this.of(head)?.columnTypes ?? []);
    if (types.length === 0) throw new Malformed();
    if (head.binary) {
      if (b.u8() !== 0) throw new Malformed();
      const nulls = b.take((types.length + 9) >> 3);
      for (let i = 0; i < types.length; i++) values.push(nulls[(i + 2) >> 3]! & (1 << ((i + 2) & 7)) ? null : this.binary(b, types[i]!));
    } else {
      for (let i = 0; i < types.length; i++) {
        const size = b.u8();
        if (size === 0xfb) values.push(null);
        else {
          b.at--;
          values.push(b.lenencBytes());
        }
      }
    }
    b.done();
    // A connection id that a client reads back by this name, as our driver does at its login. It is the
    // server's own, so it has a placeholder, and the length that follows from its digits is not kept.
    if (values.length === 2 && values[1] !== null && values[0] != null && textOf(values[0]) === "pseudo_thread_id") {
      values[1] = encoder.encode(this.shared.backends.get(Number(textOf(values[1]!))) ?? "<id?>");
      out.sized = false;
    }
    out.fields.push(["values", values]);
    return out;
  }

  /** `KILL` with the id of a connection of this recording, as a cancel sends it: the id is a placeholder. */
  private killed(sql: Uint8Array): { text: Uint8Array; sized: boolean } {
    // Only a short statement can be one: nothing else is decoded here.
    const found = sql.length <= 40 ? /^(KILL(?: QUERY| CONNECTION)? )(\d+)$/i.exec(textOf(sql) ?? "") : null;
    const known = found === null ? undefined : this.shared.backends.get(Number(found[2]));
    return known === undefined ? { text: sql, sized: true } : { text: encoder.encode(`${found![1]}${known}`), sized: false };
  }

  private column(b: Body, whole: boolean, defaults = false): Read {
    const out = read("ColumnDefinition");
    if (!whole) {
      this.columnTypes.push(0xfd);
      return out;
    }
    const add = (field: string, value: Raw): void => void out.fields.push([field, value]);
    for (const field of ["catalog", "schema", "table", "orgTable", "name", "orgName"]) add(field, b.lenencBytes());
    if ((this.ext & EXTENDED_TYPE_INFO) !== 0) add("extended", b.lenencBytes());
    if (b.lenenc() !== 0x0c) throw new Malformed();
    add("charset", b.le(2));
    add("columnLength", b.le(4));
    const type = b.u8();
    add("type", type);
    add("flags", b.le(2));
    add("decimals", b.u8());
    b.take(2);
    if (defaults && b.left > 0) add("defaultValue", b.rest());
    b.done();
    this.columnTypes.push(type);
    return out;
  }

  private eof(b: Body, length: number): { read: Read; status: number } {
    if (length !== 9 || b.u8() !== 0xfe) throw new Malformed();
    const warnings = b.le(2);
    const status = b.le(2);
    const out = read("Eof");
    out.fields.push(["warnings", warnings], ["status", status]);
    return { read: out, status };
  }

  /** An OK packet, or the one that ends the rows. It ends the command unless more results follow. */
  private ok(b: Body, whole: boolean, name: "Ok" | "EndOfRows"): { read: Read; status: number } {
    if (!whole) throw new Malformed();
    const out = read(name);
    const add = (field: string, value: Raw): void => void out.fields.push([field, value]);
    b.u8();
    const affected = b.lenenc();
    const lastInsertId = b.lenenc();
    const status = b.le(2);
    add("affectedRows", affected);
    // A row's id is a value: only that there is one is said.
    if (lastInsertId !== 0) add("lastInsertId", lastInsertId);
    add("status", status);
    add("warnings", b.le(2));
    if (!this.has(SESSION_TRACK)) {
      if (b.left > 0) add("info", b.rest());
    } else {
      if (b.left > 0) {
        const info = b.lenencBytes();
        if (info.length > 0) add("info", info);
      }
      if ((status & STATE_CHANGED) !== 0 && b.left > 0) add("state", this.state(new Body(b.lenencBytes())));
    }
    b.done();
    if (this.phase === "command" && (status & MORE_RESULTS) === 0) this.next();
    else this.step = { at: "head" };
    return { read: out, status };
  }

  /** The session tracker's entries. */
  private state(all: Body): Entry[] {
    const out: Entry[] = [];
    while (all.left > 0) {
      const kind = all.u8();
      const entry = new Body(all.lenencBytes());
      if (kind === 0) {
        // MariaDB puts several pairs in one entry, MySQL one.
        while (entry.left > 0)
          out.push([
            ["kind", kind],
            ["name", entry.lenencBytes()],
            ["value", entry.lenencBytes()],
          ]);
      } else if (kind === 5) {
        out.push([
          ["kind", kind],
          ["tx", entry.lenencBytes()],
        ]);
        entry.done();
      } else {
        out.push([
          ["kind", kind],
          ["other", entry.rest()],
        ]);
      }
    }
    return byName(out);
  }

  private error(b: Body, whole: boolean): Read {
    const out = read("Err", this.phase === "command");
    if (!whole) return out;
    if (b.u8() !== 0xff) throw new Malformed();
    out.fields.push(["errno", b.le(2)]);
    if (b.left >= 6 && textOf(b.take(1)) === "#") out.fields.push(["code", b.take(5)]);
    else b.at = 7;
    out.fields.push(["text", b.rest()]);
    return out;
  }

  private greeting(b: Body, sequence: number, whole: boolean): Read {
    if (!whole || sequence !== 0) throw new Malformed();
    if (b.left > 0 && b.take(1)[0] === 0xff) {
      b.at = 4;
      return this.error(b, whole);
    }
    b.at = 4;
    const protocol = b.u8();
    if (protocol !== 10) throw new Malformed();
    const version = textOf(b.cstring());
    const out = read("Greeting", false);
    const add = (field: string, value: Raw): void => void out.fields.push([field, value]);
    add("protocol", protocol);
    this.shared.backends.set(b.le(4), `<id:c${this.connection}>`);
    add("id", `<id:c${this.connection}>`);
    add("salt", b.take(8));
    b.take(1);
    const low = b.le(2);
    const charset = b.u8();
    const status = b.le(2);
    const high = b.le(2);
    this.serverFlags = (low | (high << 16)) >>> 0;
    const saltLength = b.u8();
    b.take(6);
    const ext = b.le(4);
    const mariadb = (this.serverFlags & LONG_PASSWORD) === 0;
    this.serverExt = mariadb ? ext : 0;
    add("flags", this.serverFlags);
    if (this.serverExt !== 0) add("extFlags", this.serverExt);
    add("charset", charset);
    add("status", status);
    add("salt2", b.take(Math.min(b.left, Math.max(13, saltLength - 8))));
    add("plugin", b.rest());
    this.shared.version ??= version;
    this.shared.mariadb ||= mariadb || (version?.includes("MariaDB") ?? false);
    this.phase = "login";
    this.sequence = 1;
    return out;
  }

  private authentication(b: Body, sequence: number, first: number, whole: boolean): Read {
    this.expect(sequence);
    if (first === 0x00) {
      if (!whole) throw new Malformed();
      const { read: out } = this.ok(b, whole, "Ok");
      out.sized = false;
      this.phase = "command";
      this.pending.length = 0;
      // Behind this, a compressed connection frames its packets another way.
      if (this.has(COMPRESS | ZSTD)) return { ...out, ends: "compressed" };
      return out;
    }
    if (first === 0xff) {
      const out = this.error(b, whole);
      out.sized = false;
      return out;
    }
    const out = read(first === 0xfe ? "AuthSwitchRequest" : "AuthMoreData", false);
    if (first !== 0xfe && first !== 0x01) throw new Malformed();
    out.fields.push(["data", b.rest()]);
    return out;
  }

  private expect(sequence: number): void {
    if (sequence !== this.sequence) throw new Malformed("out-of-sequence");
    this.sequence = (sequence + 1) & 0xff;
  }

  /** The answer at the head is complete: the next command's begins. */
  private next(): void {
    this.pending.shift();
    this.begin();
  }

  private begin(): void {
    this.step = { at: "head" };
    this.columnTypes = [];
    this.sequence = 1;
  }
}
