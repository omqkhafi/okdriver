// The MySQL-protocol wire skeleton both engines use (ADR 045): handshake v10, empty-password login,
// text protocol. Parameters need COM_STMT_EXECUTE (ADR 035), which this skeleton does not have. Packets
// are framed and read by the reader generated from spec/protocol/mysql-family.json (ADR 070). Here is
// what they mean.
import type { ByteAllocator, Bytes, CodecFailure, Decoder, Field, Param, ResetMode, RowMode, SealedCredentials, TxStatus, WireCore, WireSink } from "../../platform/contracts/index.ts";
import { at, lenenc, MysqlFamilyBackendReader } from "./reader.ts";

export interface ServerError {
  readonly kind: "server";
  readonly errno: number;
  readonly sqlState: string;
  readonly message: string;
}
export interface Unsupported {
  readonly kind: "unsupported-auth" | "unsupported-parameters";
}
/** A session pin that did not hold when it was read back (ADR 063 decision 5). */
export interface PinMismatch {
  readonly kind: "pin-mismatch";
  readonly variable: string;
}

/** What differs between the two engines at this depth. */
export interface Profile {
  /** utf8mb4 collation id named in the handshake response. */
  readonly collation: number;
}

const LONG_PASSWORD = 1, CONNECT_WITH_DB = 8, PROTOCOL_41 = 0x200, TRANSACTIONS = 0x2000, SECURE_CONNECTION = 0x8000, PLUGIN_AUTH = 0x80000, DEPRECATE_EOF = 0x1000000, SESSION_TRACK = 0x800000;
/** Server status: session state information follows in this OK packet. */
const STATE_CHANGED = 0x4000;
/** The entry types of the schema and of the transaction state among that information. */
const TRACK_SCHEMA = 1, TRACK_STATE = 5;
const MAX_PACKET = 0xffffff;
const NO_FIELDS: readonly Field[] = Object.freeze([]);
const NO_ROWS: unknown[] = [];
/** Run after the login and after a reset (ADR 063 decision 5). */
const PINS = ["SET NAMES utf8mb4", "SET time_zone='+00:00'"] as const;
/** Behind the pins where the server can track: the state of the transaction on every OK that changes it (ADR 067). */
const TRACK = "SET SESSION session_track_transaction_info='STATE'";
const TRACKED_PINS = [...PINS, TRACK] as const;
/**
 * On a connection with no database, which has none to return to (ADR 064 decision 7): set so that the
 * server names a schema change, and read back.
 */
const WATCH = "SET session_track_schema=1";
const WATCHED = "SELECT @@session_track_schema";
/** Sent behind the pins: reads them back, and asks which connection the statement ran on. */
const VERIFY = "SELECT @@character_set_client, @@character_set_connection, @@character_set_results, @@time_zone, CONNECTION_ID()";
const PINNED = [
  ["character_set_client", "utf8mb4"],
  ["character_set_connection", "utf8mb4"],
  ["character_set_results", "utf8mb4"],
  ["time_zone", "+00:00"],
] as const;

const text: Decoder = (b, s, e) => b.toString("utf8", s, e);
const number: Decoder = (b, s, e) => Number(b.toString("latin1", s, e));
const bigint: Decoder = (b, s, e) => BigInt(b.toString("latin1", s, e));
// The constructor, not `from`: `from` walks its argument as an iterable and allocates on the way (ADR 070).
const binary: Decoder = (b, s, e) => new Uint8Array(b.subarray(s, e));
const BY_TYPE: Record<number, Decoder> = { 1: number, 2: number, 3: number, 4: number, 5: number, 8: bigint, 9: number, 13: number };
/** String and blob column types: with the binary collation their value is bytes. */
const STRINGS = new Set([15, 249, 250, 251, 252, 253, 254, 255]);

type Step = "greeting" | "auth" | "watch" | "pins" | "track" | "head" | "columns" | "rows" | "status";

type Row = unknown[] | Record<string, unknown>;

export class MysqlFamilyCore extends MysqlFamilyBackendReader<Row> implements WireCore {
  private step: Step = "greeting";
  // `#` below: rows and server errors of a statement in flight stay out of inspection output.
  /** The sequence number of the packet being read. */
  private sequence = 0;
  /** The last OK packet's affected rows. */
  private affected = 0;
  /** The last ERR packet. */
  #fault: ServerError | undefined;
  private threadId: number | null = null;
  private version = "";
  private tx: TxStatus = "unknown";
  private pin = 0;
  /** The capability was negotiated: an OK packet's state changes are in the tracked form. */
  private sessionTrack = false;
  /** The server advertised the capability and has not refused the variable. */
  private tracking = false;
  /** A schema change is reported: `session_track_schema` was set and read back as on. */
  private watched = false;
  /** The server reported a schema change. Never cleared after the login: the connection is not reused. */
  private moved = false;
  /** The flags the tracker last named for an open transaction, one bit for each; 0 outside one. */
  private seen = 0;
  /** How often the tracker showed that the open transaction was replaced by a new one. */
  restarts = 0;
  private columns = 0;
  private column = 0;
  private fields: Field[] = [];
  private decoders: Decoder[] = [];
  private readonly definitions: Bytes[] = [];
  private unchanged = false;
  private cached: readonly Field[] = NO_FIELDS;
  #rows: unknown[] | null = null;
  private decodeError: CodecFailure | undefined;
  /** A server error, kept until the server has said what it left of the transaction. */
  #refusal: ServerError | undefined;
  /** How the next answers are read, oldest first. `verify` and `watched` are the core's own read-backs. */
  private mode: RowMode | "verify" | "watched" | undefined;
  private readonly modes: (RowMode | "verify" | "watched")[] = [];
  private ready = false;

  constructor(
    private readonly sink: WireSink,
    bytes: ByteAllocator,
    private readonly credentials: SealedCredentials,
    private readonly profile: Profile,
  ) {
    super(bytes);
  }

  /** The server speaks first. */
  start(): null {
    return null;
  }

  private frame(sequence: number, length: number): Bytes {
    if (length >= MAX_PACKET) throw { kind: "codec", direction: "encode", reason: "a packet of 16 MiB or more is not supported" } satisfies CodecFailure;
    const out = this.bytes.alloc(4 + length);
    out[0] = length;
    out[1] = length >>> 8;
    out[2] = length >>> 16;
    out[3] = sequence;
    return out;
  }

  private command(code: number, argument = ""): Bytes {
    const out = this.frame(0, 1 + this.bytes.byteLength(argument));
    out[4] = code;
    if (argument !== "") out.write(argument, 5);
    return out;
  }

  private expect(mode: RowMode | "verify" | "watched"): void {
    if (this.mode === undefined) this.mode = mode;
    else this.modes.push(mode);
  }

  query(sql: string, params: readonly Param[], mode: RowMode): Bytes {
    // No client-side interpolation (ADR 035).
    if (params.length > 0) throw { kind: "unsupported-parameters" } satisfies Unsupported;
    const out = this.command(0x03, sql);
    this.expect(mode);
    return out;
  }

  ping(): Bytes {
    this.expect("array");
    return this.command(0x0e);
  }

  release(reset: ResetMode, rollback: boolean): readonly Bytes[] {
    const steps: Bytes[] = [];
    if (rollback) steps.push(this.query("ROLLBACK", [], "array"));
    if (reset === "none") return steps;
    this.expect("array");
    steps.push(this.command(0x1f)); // COM_RESET_CONNECTION
    if (this.credentials.database !== undefined) {
      this.expect("array");
      steps.push(this.command(0x02, this.credentials.database)); // COM_INIT_DB: the reset keeps the database
    } else if (this.watched) {
      // The reset put the variable back to the global value.
      steps.push(this.query(WATCH, [], "array"));
      this.expect("watched");
      steps.push(this.command(0x03, WATCHED));
    }
    for (const sql of this.tracking ? TRACKED_PINS : PINS) steps.push(this.query(sql, [], "array"));
    this.expect("verify");
    steps.push(this.command(0x03, VERIFY));
    return steps;
  }

  /** Without a database, a changed schema stays for the next holder, and an unwatched one is not seen. */
  reusable(held: boolean): boolean {
    return this.credentials.database !== undefined || (!this.moved && (this.watched || !held));
  }

  terminate(): Bytes {
    return this.command(0x01);
  }

  /** The greeting's connection id, never CONNECTION_ID() (FS-24). */
  cancelKey(): number | null {
    return this.threadId;
  }

  private serverError(b: Bytes, s: number, e: number): ServerError {
    this.readErr(b, s, e);
    const error = this.#fault as ServerError;
    this.#fault = undefined;
    return error;
  }

  protected onErr(b: Bytes, errno: number, stateStart: number, stateEnd: number, messageStart: number, messageEnd: number): void {
    this.#fault = { kind: "server", errno, sqlState: stateEnd === 0 ? "" : b.toString("latin1", stateStart, stateEnd), message: b.toString("utf8", messageStart, messageEnd) };
  }

  protected packet(b: Bytes, s: number, e: number, sequence: number): void {
    this.sequence = sequence;
    switch (this.step) {
      case "greeting":
        if (b[s] === 0xff) return this.sink.failure(this.serverError(b, s, e), "unknown", true);
        if (b[s] !== 10) throw new Error("unknown handshake version");
        return this.readGreeting(b, s, e);
      case "auth":
        return this.auth(b, s, e);
      case "watch":
        // Refused by the server or a proxy: the login goes on, unwatched.
        if (b[s] === 0xff) return this.startPins();
        this.readOk(b, s, e);
        this.step = "head";
        this.expect("watched");
        return this.sink.reply(this.command(0x03, WATCHED));
      case "pins":
        if (b[s] === 0xff) return this.sink.failure(this.serverError(b, s, e), "unknown", true);
        this.readOk(b, s, e);
        return this.nextPin();
      case "track":
        // A server or a proxy that refuses it leaves the status flags: detection is as without it.
        if (b[s] === 0xff) this.tracking = false;
        else this.readOk(b, s, e);
        return this.ask();
      case "head":
        return this.head(b, s, e);
      case "columns":
        return this.definition(b, s, e);
      case "rows":
        return this.row(b, s, e);
      case "status":
        return this.asked(b, s, e);
    }
  }

  protected onGreeting(b: Bytes, _version: number, versionStart: number, versionEnd: number, connectionId: number, capabilitiesHigh: number): void {
    this.version = b.toString("latin1", versionStart, versionEnd);
    this.threadId = connectionId;
    this.sessionTrack = this.tracking = (capabilitiesHigh & (SESSION_TRACK >>> 16)) !== 0;
    const { user, database } = this.credentials;
    const password = this.credentials.password();
    if (password !== undefined && password !== "") return this.sink.failure({ kind: "unsupported-auth" } satisfies Unsupported, "unknown", true);
    const flags = LONG_PASSWORD | PROTOCOL_41 | TRANSACTIONS | SECURE_CONNECTION | PLUGIN_AUTH | DEPRECATE_EOF | (database === undefined ? 0 : CONNECT_WITH_DB) | (this.tracking ? SESSION_TRACK : 0);
    const plugin = "mysql_native_password";
    const names = this.bytes.byteLength(user) + 1 + (database === undefined ? 0 : this.bytes.byteLength(database) + 1);
    const out = this.frame(this.sequence + 1, 32 + names + 1 + plugin.length + 1);
    out.fill(0, 4);
    for (let i = 0; i < 4; i++) out[4 + i] = flags >>> (8 * i);
    out[11] = 1; // max packet 16 MiB
    out[12] = this.profile.collation;
    let o = 36;
    o += out.write(user, o) + 1;
    o += 1; // an empty password sends an empty answer
    if (database !== undefined) o += out.write(database, o) + 1;
    out.write(plugin, o, "latin1");
    this.step = "auth";
    this.sink.reply(out);
  }

  private auth(b: Bytes, s: number, e: number): void {
    const kind = b[s] as number;
    if (kind === 0x00) {
      this.readOk(b, s, e);
      if (this.credentials.database !== undefined || !this.sessionTrack) return this.startPins();
      this.step = "watch";
      return this.sink.reply(this.command(0x03, WATCH));
    }
    if (kind === 0xff) return this.sink.failure(this.serverError(b, s, e), "unknown", true);
    // AuthSwitchRequest: the empty answer for an empty password.
    if (kind === 0xfe) return this.sink.reply(this.frame(this.sequence + 1, 0));
    if (kind === 0x01) return this.readAuthMoreData(b, s, e);
    this.refuseAuth();
  }

  /** AuthMoreData 3: OK follows. */
  protected onAuthMoreData(b: Bytes, _header: number, dataStart: number): void {
    if (b[dataStart] !== 3) this.refuseAuth();
  }

  private refuseAuth(): void {
    this.sink.failure({ kind: "unsupported-auth" } satisfies Unsupported, "unknown", true);
  }

  private startPins(): void {
    this.step = "pins";
    this.nextPin();
  }

  private nextPin(): void {
    const sql = PINS[this.pin++];
    if (sql !== undefined) return this.sink.reply(this.command(0x03, sql));
    if (!this.tracking) return this.ask();
    this.step = "track";
    this.sink.reply(this.command(0x03, TRACK));
  }

  private ask(): void {
    this.step = "head";
    this.expect("verify");
    this.sink.reply(this.command(0x03, VERIFY));
  }

  /** The login ends here, and so does the pin step of a reset. A wrong pin is fatal in both. */
  private verified(rows: unknown[]): void {
    const row = rows[0] as unknown[] | undefined;
    const wrong = PINNED.find(([, value], i) => row?.[i] !== value);
    if (wrong !== undefined) return this.sink.failure({ kind: "pin-mismatch", variable: wrong[0] } satisfies PinMismatch, this.tx, true);
    if (this.ready) return this.sink.result({ fields: NO_FIELDS, rows: NO_ROWS.slice(), affectedRows: null }, this.tx);
    this.ready = true;
    // What an `init_connect` chose is the schema every connection starts on.
    this.moved = false;
    // Through a proxy that answers from its backend the two ids differ; the engine reads them in `pooler`.
    const params = { greetingConnectionId: String(this.threadId), connectionId: String((row as unknown[])[4]) };
    this.sink.loggedIn({ version: this.version, params }, this.tx);
  }

  protected onOk(b: Bytes, affectedRows: number, status: number, infoStart: number, infoEnd: number): void {
    this.affected = affectedRows;
    this.tx = status & 1 ? "in-transaction" : "idle";
    // Behind the flags: the warning count, then the message and the state changes.
    if (this.sessionTrack && status & STATE_CHANGED) this.track(b, infoStart, infoEnd);
  }

  protected onEndOfRows(b: Bytes, affectedRows: number, status: number, infoStart: number, infoEnd: number): void {
    this.onOk(b, affectedRows, status, infoStart, infoEnd);
  }

  /**
   * The transaction state is eight characters: `T` or `I` for an open one, then what it has done so
   * far. That is only added to while the transaction lasts, so a flag that went away with a transaction
   * still open means a new one. The server sends the state only when it differs from the last one sent:
   * a new transaction with the same flags is not seen (ADR 067).
   */
  private track(b: Bytes, o: number, e: number): void {
    const message = lenenc(b, o);
    o = at + message;
    if (o >= e) return;
    const total = lenenc(b, o);
    o = at;
    for (const end = o + total; o < end; ) {
      const type = b[o];
      const length = lenenc(b, o + 1);
      o = at + length;
      if (type === TRACK_SCHEMA) this.moved = true;
      if (type !== TRACK_STATE) continue;
      // The entry holds one string, whose length is one byte.
      const state = at + 1;
      let flags = 0;
      for (let i = 0; i < 8; i++) if (b[state + i] !== 0x5f) flags |= 1 << i;
      const open = (flags & 1) !== 0;
      if (open && (this.seen & ~flags) !== 0) this.restarts++;
      this.seen = open ? flags : 0;
    }
  }

  private head(b: Bytes, s: number, e: number): void {
    const kind = b[s] as number;
    if (kind === 0x00) {
      this.readOk(b, s, e);
      return this.answer(NO_FIELDS, NO_ROWS.slice(), this.affected);
    }
    if (kind === 0xff) return this.refused(this.serverError(b, s, e));
    this.readColumnCount(b, s, e);
  }

  protected onColumnCount(columnCount: number): void {
    this.columns = columnCount;
    this.column = 0;
    this.unchanged = this.definitions.length === this.columns;
    this.step = "columns";
  }

  private definition(b: Bytes, s: number, e: number): void {
    const i = this.column++;
    const last = this.definitions[i];
    let same = this.unchanged && last !== undefined && last.length === e - s;
    for (let k = 0; same && k < e - s; k++) same = (last as Bytes)[k] === b[s + k];
    if (!same) {
      if (this.unchanged) this.fields = this.fields.slice(0, i);
      this.unchanged = false;
      const copy = this.bytes.alloc(e - s);
      copy.set(b.subarray(s, e), 0);
      this.definitions[i] = copy;
      this.readColumnDefinition41(b, s, e);
    }
    if (this.column === this.columns) {
      this.definitions.length = this.columns;
      if (!this.unchanged) {
        this.fields.length = this.columns;
        this.cached = Object.freeze(this.fields.slice());
      }
      this.step = "rows";
    }
  }

  /** The column just counted by `definition` is the one this packet describes. */
  protected onColumnDefinition41(b: Bytes, nameStart: number, nameEnd: number, charset: number, type: number, flags: number): void {
    const i = this.column - 1;
    const field: Field = Object.freeze({ name: b.toString("utf8", nameStart, nameEnd), typeId: type, format: "text", flags });
    this.fields[i] = field;
    this.decoders[i] = BY_TYPE[type] ?? (charset === 63 && STRINGS.has(type) ? binary : text);
  }

  private row(b: Bytes, s: number, e: number): void {
    const kind = b[s] as number;
    if (kind === 0xfe && e - s < MAX_PACKET) {
      this.readEndOfRows(b, s, e);
      return this.decodeError === undefined ? this.answer(this.cached, this.#rows ?? [], null) : this.failed(this.decodeError);
    }
    if (kind === 0xff) return this.refused(this.serverError(b, s, e));
    this.readTextRow(b, s, e, this.columns);
  }

  protected beginTextRowValues(n: number): Row {
    return this.mode === "object" ? {} : new Array<unknown>(n);
  }

  protected itemTextRowValues(row: Row, i: number, b: Bytes, from: number, length: number): void {
    let value: unknown = null;
    const mode = this.mode as RowMode;
    if (length >= 0) {
      const to = from + length;
      try {
        value = mode === "raw" ? (this.decoders[i] === binary ? binary(b, from, to) : b.toString("utf8", from, to)) : (this.decoders[i] as Decoder)(b, from, to);
      } catch {
        this.decodeError = undecodable(i, this.cached[i]);
      }
    }
    if (mode === "object") {
      const name = (this.cached[i] as Field).name;
      if (name === "__proto__") Object.defineProperty(row, name, { value, enumerable: true, writable: true, configurable: true });
      else (row as Record<string, unknown>)[name] = value;
    } else (row as unknown[])[i] = value;
  }

  protected endTextRowValues(row: Row): void {
    if (this.#rows === null) this.#rows = [row];
    else this.#rows.push(row);
  }

  private done(): void {
    this.step = "head";
    this.#rows = null;
    this.decodeError = undefined;
    this.mode = this.modes.length === 0 ? undefined : this.modes.shift();
  }

  private answer(fields: readonly Field[], rows: unknown[], affectedRows: number | null): void {
    const mode = this.mode;
    this.done();
    if (mode === "verify") return this.verified(rows);
    if (mode === "watched") return this.readBack(rows);
    this.sink.result({ fields, rows, affectedRows }, this.tx);
  }

  private readBack(rows: unknown[]): void {
    // MariaDB and MySQL do not name a boolean variable's type alike.
    const value = String((rows[0] as unknown[] | undefined)?.[0]);
    this.watched = value === "1" || value === "ON";
    if (!this.ready) return this.startPins();
    this.sink.result({ fields: NO_FIELDS, rows: NO_ROWS.slice(), affectedRows: null }, this.tx);
  }

  /**
   * An ERR packet carries no status flags, and the server may have rolled the transaction back. So the
   * server is asked, with a ping, before the error is reported. With commands written behind, the ping's
   * answer would come after theirs: the status is unknown until the next of them answers.
   */
  private refused(error: ServerError): void {
    // A proxy that takes the SET and refuses the read-back at the login: unwatched, as above.
    if (!this.ready && this.mode === "watched") {
      this.done();
      return this.startPins();
    }
    if (this.modes.length > 0) {
      this.done();
      return this.sink.failure(error, "unknown", false);
    }
    this.#refusal = error;
    this.step = "status";
    this.sink.reply(this.command(0x0e));
  }

  private asked(b: Bytes, s: number, e: number): void {
    if (b[s] === 0x00) this.readOk(b, s, e);
    else this.tx = "unknown";
    const refusal = this.#refusal;
    this.#refusal = undefined;
    this.failed(refusal);
  }

  private failed(error: unknown): void {
    this.done();
    this.sink.failure(error, this.tx, false);
  }
}

const undecodable = (index: number, field: Field | undefined): CodecFailure => ({
  kind: "codec",
  direction: "decode",
  index,
  ...(field === undefined ? {} : { type: `${field.typeId}` }),
  reason: "the value is not in the form its type needs",
});
