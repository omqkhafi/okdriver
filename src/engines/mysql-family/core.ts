// The MySQL-protocol wire skeleton both engines use (ADR 045): handshake v10, empty-password login,
// text protocol. Parameters need COM_STMT_EXECUTE (ADR 035), which this skeleton does not have. Packets
// are framed and read by the reader generated from spec/protocol/mysql-family.json (ADR 070). Here is
// what they mean.
import { writeZeroTerminated, type ByteAllocator, type Bytes, type CodecFailure, type Decoder, type Field, type LoginFacts, type Param, type ResetMode, type Result, type RowMode, type SealedCredentials, type TxStatus, type WireCore, type WireSink } from "../../platform/contracts/index.ts";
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
/**
 * ProxySQL answers exactly these bytes itself, in its own name and before its query rules (ADR 076).
 * A server answers with its build's comment. The comparison there is by case: keep it in lower case.
 */
const IDENTIFY = "select @@version_comment limit 1";
const PROXYSQL_COMMENT = "(ProxySQL)";
/**
 * Behind the pins: reads them back, at the login with the id of the connection the statement ran on. `SHOW`,
 * not `SELECT @@`: an `@@` in a statement ends ProxySQL's sharing of the backend for the whole session. A
 * reset of a connection that is not proxied has nothing shared to lose, and reads with `@@`: the server
 * answers it several times sooner than a `SHOW`, and the reset runs behind every `transaction()` (ADR 076).
 */
const VERIFY = "SHOW VARIABLES WHERE Variable_name IN ('character_set_client','character_set_connection','character_set_results','time_zone','pseudo_thread_id')";
const PINNED = [
  ["character_set_client", "utf8mb4"],
  ["character_set_connection", "utf8mb4"],
  ["character_set_results", "utf8mb4"],
  ["time_zone", "+00:00"],
] as const;
const VERIFY_DIRECT = `SELECT ${PINNED.map(([name]) => `@@${name}`).join(", ")}`;
/** Only on a connection shown to own its backend: the state of the transaction on every OK that changes it (ADR 067). */
const TRACK = "SET SESSION session_track_transaction_info='STATE'";
/**
 * On a connection with no database, which has none to return to (ADR 064 decision 7): set so that the
 * server names a schema change, and read back.
 */
const WATCH = "SET session_track_schema=1";
const WATCHED = "SHOW VARIABLES WHERE Variable_name='session_track_schema'";
/** The read-back of a reset on a connection that is not proxied, as with `VERIFY_DIRECT`. */
const WATCHED_DIRECT = "SELECT @@session_track_schema";
/**
 * Without the tracker, the server is asked whether a transaction is still the same one: the savepoint set
 * before a statement is there behind it only if the transaction is (ADR 076).
 */
const MARK = "SAVEPOINT okd_same_transaction";
const UNMARK = "RELEASE SAVEPOINT okd_same_transaction";
/**
 * Statements that cannot end a transaction, also not through a function or a trigger, and the ones that
 * act on savepoints, which would take the driver's with them. Every other one is asked about.
 */
const KEEPS = /^(?:\s|(?:--\s|#)[^\n]*\n|\/\*(?!M?!)[^*]*(?:\*(?!\/)[^*]*)*\*\/)*(?:\(\s*)*(?:select|insert|update|delete|replace|with|do|load\s+(?:data|xml)|show|savepoint|release|rollback(?:\s+work)?\s+to)\b/i;

/**
 * A `COMMIT` or `ROLLBACK` and nothing else, the driver's own among them. It needs no savepoint: a
 * transaction still open behind one that succeeded is another one, by `AND CHAIN` or `completion_type`.
 */
const ENDS = /^\s*(?:commit|rollback)(?:\s+work)?(?:\s+and(?:\s+no)?\s+chain)?(?:(?:\s+no)?\s+release)?\s*;?\s*$/i;

type Proxy = "proxysql" | "proxy";
/** What any login of a pool has seen, by the pool's credentials: no later one of it is taken for direct. */
const PROXIED = new WeakMap<SealedCredentials, Proxy>();

const text: Decoder = (b, s, e) => b.toString("utf8", s, e);
const number: Decoder = (b, s, e) => Number(b.toString("latin1", s, e));
const bigint: Decoder = (b, s, e) => BigInt(b.toString("latin1", s, e));
// The constructor, not `from`: `from` walks its argument as an iterable and allocates on the way (ADR 070).
const binary: Decoder = (b, s, e) => new Uint8Array(b.subarray(s, e));
const BY_TYPE: Record<number, Decoder> = { 1: number, 2: number, 3: number, 4: number, 5: number, 8: bigint, 9: number, 13: number };
/** String and blob column types: with the binary collation their value is bytes. */
const STRINGS = new Set([15, 249, 250, 251, 252, 253, 254, 255]);

type Step = "greeting" | "auth" | "pins" | "head" | "columns" | "rows" | "status";
/**
 * How an answer is read: a statement's row mode, or one of the core's own. `identify` and `verify` read the
 * login back, `tracked`, `watching` and `watched` follow them, `ending` is a bare `COMMIT` or `ROLLBACK`
 * without the tracker, `marked` and `unmarked` are the savepoint, and `nudge` is read and dropped.
 */
type Mode = RowMode | "identify" | "verify" | "tracked" | "watching" | "watched" | "ending" | "marked" | "unmarked" | "nudge";

type Row = unknown[] | Record<string, unknown>;
/** One of the two is there. */
type Held = { readonly result?: Result; readonly error?: unknown };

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
  /** The tracker is on: the connection owns its backend and the server took the variable. */
  private tracking = false;
  /** The login's answer to `IDENTIFY`. */
  private comment: unknown;
  /** The login's facts, until the statements behind the read-back are answered. */
  private facts: LoginFacts | undefined;
  /** The answer of a marked statement, until the savepoint says what became of the transaction. */
  #held: Held | undefined;
  /** The proxy the login saw, which may answer some commands itself. */
  private proxied: Proxy | undefined;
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
  /** How the next answers are read, oldest first. */
  private mode: Mode | undefined;
  private readonly modes: Mode[] = [];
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

  /** Several commands in one write: the server answers them in order. */
  private flight(...commands: readonly Bytes[]): Bytes {
    let length = 0;
    for (const c of commands) length += c.length;
    const out = this.bytes.alloc(length);
    let o = 0;
    for (const c of commands) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }

  private expect(mode: Mode): void {
    if (this.mode === undefined) this.mode = mode;
    else this.modes.push(mode);
  }

  query(sql: string, params: readonly Param[], mode: RowMode): Bytes {
    // No client-side interpolation (ADR 035).
    if (params.length > 0) throw { kind: "unsupported-parameters" } satisfies Unsupported;
    let expected: Mode = mode;
    if (!this.tracking && this.tx === "in-transaction") {
      if (ENDS.test(sql)) expected = "ending";
      // ProxySQL's own answer to `IDENTIFY` says that no transaction is open: the savepoint's answer says it again.
      else if (!KEEPS.test(sql) || sql === IDENTIFY) return this.marked(sql, mode);
    }
    const out = this.command(0x03, sql);
    this.expect(expected);
    return out;
  }

  /** One flight and one answer to the caller, so it costs no round trip. */
  private marked(sql: string, mode: RowMode): Bytes {
    const out = this.flight(this.command(0x03, MARK), this.command(0x03, sql), this.command(0x03, UNMARK));
    this.expect("marked");
    this.expect(mode);
    this.expect("unmarked");
    return out;
  }

  ping(): Bytes {
    this.expect("array");
    return this.command(0x0e);
  }

  release(reset: ResetMode, rollback: boolean): readonly Bytes[] {
    const steps: Bytes[] = [];
    // The driver's own steps are not marked: a release ends whatever is open.
    const step = (sql: string, mode: Mode = "array"): void => {
      this.expect(mode);
      steps.push(this.command(0x03, sql));
    };
    if (rollback) step("ROLLBACK");
    if (reset === "none") return steps;
    this.expect("array");
    steps.push(this.command(0x1f)); // COM_RESET_CONNECTION
    if (this.credentials.database !== undefined) {
      this.expect("array");
      steps.push(this.command(0x02, this.credentials.database)); // COM_INIT_DB: the reset keeps the database
    } else if (this.watched) {
      // The reset put the variable back to the global value.
      step(WATCH);
      step(this.proxied === undefined ? WATCHED_DIRECT : WATCHED, "watched");
    }
    for (const sql of PINS) step(sql);
    if (this.tracking) step(TRACK);
    step(this.proxied === undefined ? VERIFY_DIRECT : VERIFY, "verify");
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
      case "pins":
        if (b[s] === 0xff) return this.sink.failure(this.serverError(b, s, e), "unknown", true);
        this.readOk(b, s, e);
        return this.nextPin();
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
    this.sessionTrack = (capabilitiesHigh & (SESSION_TRACK >>> 16)) !== 0;
    const { user, database } = this.credentials;
    const password = this.credentials.password();
    if (password !== undefined && password !== "") return this.sink.failure({ kind: "unsupported-auth" } satisfies Unsupported, "unknown", true);
    const flags = LONG_PASSWORD | PROTOCOL_41 | TRANSACTIONS | SECURE_CONNECTION | PLUGIN_AUTH | DEPRECATE_EOF | (database === undefined ? 0 : CONNECT_WITH_DB) | (this.sessionTrack ? SESSION_TRACK : 0);
    const plugin = "mysql_native_password";
    const names = this.bytes.byteLength(user) + 1 + (database === undefined ? 0 : this.bytes.byteLength(database) + 1);
    const out = this.frame(this.sequence + 1, 32 + names + 1 + plugin.length + 1);
    out.fill(0, 4);
    for (let i = 0; i < 4; i++) out[4 + i] = flags >>> (8 * i);
    out[11] = 1; // max packet 16 MiB
    out[12] = this.profile.collation;
    let o = 36;
    o = writeZeroTerminated(out, o, user, "user");
    o += 1; // an empty password sends an empty answer
    if (database !== undefined) o = writeZeroTerminated(out, o, database, "database");
    writeZeroTerminated(out, o, plugin, "the authentication plugin");
    this.step = "auth";
    this.sink.reply(out);
  }

  private auth(b: Bytes, s: number, e: number): void {
    const kind = b[s] as number;
    if (kind === 0x00) {
      this.readOk(b, s, e);
      this.step = "pins";
      return this.nextPin();
    }
    if (kind === 0xff) return this.sink.failure(this.serverError(b, s, e), "unknown", true);
    // AuthSwitchRequest: the empty answer for an empty password.
    if (kind === 0xfe) return this.sink.reply(this.frame(this.sequence + 1, 0));
    if (kind === 0x01) return this.readAuthMoreData(b, s, e);
    this.refuseAuth();
  }

  /** AuthMoreData 3: OK follows. */
  protected onAuthMoreData(b: Bytes, _header: number, dataStart: number, dataEnd: number): void {
    if (dataStart === dataEnd || b[dataStart] !== 3) this.refuseAuth();
  }

  private refuseAuth(): void {
    this.sink.failure({ kind: "unsupported-auth" } satisfies Unsupported, "unknown", true);
  }

  /** Behind the pins, in one flight: who answers, and the pins read back. */
  private nextPin(): void {
    const sql = PINS[this.pin++];
    if (sql !== undefined) return this.sink.reply(this.command(0x03, sql));
    this.step = "head";
    this.expect("identify");
    this.expect("verify");
    this.sink.reply(this.flight(this.command(0x03, IDENTIFY), this.command(0x03, VERIFY)));
  }

  /** The login's read-back, and the pin step of a reset. A wrong pin is fatal in both. */
  private verified(rows: unknown[]): void {
    // `VERIFY_DIRECT` answers one row in the order of `PINNED`, `VERIFY` one row for each name.
    const direct = this.ready && this.proxied === undefined;
    const read = new Map<string, unknown>(
      direct ? PINNED.map(([name], i) => [name, (rows[0] as unknown[])[i]]) : (rows as unknown[][]).map((row) => [String(row[0]).toLowerCase(), row[1]]),
    );
    const wrong = PINNED.find(([name, value]) => read.get(name) !== value);
    if (wrong !== undefined) return this.sink.failure({ kind: "pin-mismatch", variable: wrong[0] } satisfies PinMismatch, this.tx, true);
    if (this.ready) return this.sink.result({ fields: NO_FIELDS, rows: NO_ROWS.slice(), affectedRows: null }, this.tx);
    this.identified(String(read.get("pseudo_thread_id")));
  }

  /**
   * Only a connection that is direct, by everything seen so far, gets the tracker: `SET SESSION` ends a
   * proxy's sharing of the backend. ProxySQL names no schema change, so it is not asked to watch one.
   */
  private identified(connectionId: string): void {
    const greeting = String(this.threadId);
    const proxy = this.proxy(connectionId !== greeting);
    this.proxied = proxy;
    const params = { greetingConnectionId: greeting, connectionId, ...(proxy === undefined ? {} : { proxy }) };
    this.facts = { version: this.version, params };
    const behind: Bytes[] = [];
    const next = (mode: Mode, sql: string): void => {
      this.expect(mode);
      behind.push(this.command(0x03, sql));
    };
    if (this.sessionTrack && proxy === undefined) next("tracked", TRACK);
    if (this.sessionTrack && proxy !== "proxysql" && this.credentials.database === undefined) {
      next("watching", WATCH);
      next("watched", WATCHED);
    }
    if (behind.length === 0) return this.loggedIn();
    this.sink.reply(this.flight(...behind));
  }

  /** Two ids that differ show a proxy and two that are equal show nothing, so what was seen is kept. */
  private proxy(idsDiffer: boolean): Proxy | undefined {
    const seen = PROXIED.get(this.credentials);
    const here = this.comment === PROXYSQL_COMMENT || this.version === "5.5.30" ? "proxysql" : idsDiffer ? "proxy" : undefined;
    const proxy = seen === "proxysql" ? seen : (here ?? seen);
    if (proxy !== undefined) PROXIED.set(this.credentials, proxy);
    return proxy;
  }

  private loggedIn(): void {
    const facts = this.facts as LoginFacts;
    this.facts = undefined;
    this.ready = true;
    // What an `init_connect` chose is the schema every connection starts on.
    this.moved = false;
    this.sink.loggedIn(facts, this.tx);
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
   *
   * Read by hand, so held to its ends by hand (ADR 081): the message, the state and each entry.
   */
  private track(b: Bytes, o: number, e: number): void {
    if (o === e) return;
    const message = lenenc(b, o);
    o = at + message;
    if (o > e) throw stateCrossed();
    if (o === e) return;
    const total = lenenc(b, o);
    o = at;
    const end = o + total;
    if (end > e) throw stateCrossed();
    while (o < end) {
      const type = b[o];
      const length = lenenc(b, o + 1);
      o = at + length;
      if (o > end) throw stateCrossed();
      if (type === TRACK_SCHEMA) this.moved = true;
      if (type !== TRACK_STATE) continue;
      // The entry holds one string of eight characters, whose length is one byte.
      const state = at + 1;
      if (length !== 9 || b[at] !== 8) throw stateCrossed();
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
    switch (mode) {
      case "identify":
        this.comment = (rows[0] as unknown[] | undefined)?.[0];
        return;
      case "verify":
        return this.verified(rows);
      case "tracked":
        this.tracking = true;
        return this.followed();
      case "watching":
        return this.followed();
      case "watched":
        return this.readBack(rows);
      case "marked":
      case "nudge":
        return;
      case "unmarked":
        return this.unmarked(true);
      case "ending":
        if (this.tx === "in-transaction") this.restarts++;
    }
    const result = { fields, rows, affectedRows };
    if (this.mode === "unmarked") this.#held = { result };
    else this.sink.result(result, this.tx);
  }

  /** A statement behind the login's read-back is answered, or refused. */
  private followed(): void {
    if (!this.ready && this.mode === undefined) this.loggedIn();
  }

  private readBack(rows: unknown[]): void {
    // MariaDB and MySQL do not name a boolean variable's value alike. It is the last column of both
    // read-backs: `SHOW` names the variable ahead of it.
    const value = String((rows[0] as unknown[] | undefined)?.at(-1));
    this.watched = value === "1" || value === "ON";
    if (!this.ready) return this.followed();
    this.sink.result({ fields: NO_FIELDS, rows: NO_ROWS.slice(), affectedRows: null }, this.tx);
  }

  /**
   * The savepoint around a statement is answered. Gone, with a transaction open: it is another one, or
   * that cannot be told. After a statement that succeeded its OK has said what is open; after one that
   * failed the server is asked.
   */
  private unmarked(there: boolean): void {
    const held = this.#held as Held;
    this.#held = undefined;
    if (!there && this.tx !== "idle") this.restarts++;
    if (held.result !== undefined) this.sink.result(held.result, this.tx);
    else this.sink.failure(held.error, this.tx, false);
  }

  /**
   * An ERR packet carries no status flags, and the server may have rolled the transaction back. So the
   * server is asked before the error is reported. With commands written behind, the answer would come
   * after theirs: the status is unknown until the next of them answers.
   */
  private refused(error: ServerError): void {
    const mode = this.mode;
    switch (mode) {
      // A server or a proxy may refuse any of these: the login goes on without what it was for. A
      // savepoint that could not be set is found missing behind the statement.
      case "identify":
      case "marked":
      case "nudge":
        return this.done();
      case "tracked":
      case "watching":
      case "watched":
        if (this.ready) break;
        // Unwatched, whatever the variable reads: the read-back behind a refused SET is not looked at.
        if (mode === "watching") this.modes[0] = "watching";
        this.done();
        return this.followed();
      case "unmarked": {
        this.done();
        if (this.#held?.result === undefined) {
          if (this.mode === undefined) return this.ask(error);
          this.tx = "unknown";
        }
        // MaxScale with connection sharing keeps the backend for a session whose flight ended a
        // transaction and then failed, until one more command arrives. Its answer is not waited for.
        if (this.proxied === "proxy" && this.tx !== "in-transaction") {
          this.expect("nudge");
          this.sink.reply(this.command(0x03, "DO 1"));
        }
        return this.unmarked(false);
      }
    }
    if (this.modes[0] === "unmarked") {
      this.done();
      this.#held = { error };
      return;
    }
    if (this.modes.length > 0) {
      this.done();
      return this.sink.failure(error, "unknown", false);
    }
    this.ask(error);
  }

  private ask(refusal: ServerError): void {
    this.#refusal = refusal;
    this.step = "status";
    // ProxySQL answers a ping itself, with the flags from before the error. A statement reaches the server.
    this.sink.reply(this.proxied !== undefined ? this.command(0x03, "DO 1") : this.command(0x0e));
  }

  private asked(b: Bytes, s: number, e: number): void {
    if (b[s] === 0x00) this.readOk(b, s, e);
    else this.tx = "unknown";
    const refusal = this.#refusal;
    this.#refusal = undefined;
    // Asked because the savepoint was gone, which was answered already.
    if (this.#held !== undefined) {
      this.step = "head";
      return this.unmarked(false);
    }
    this.failed(refusal);
  }

  private failed(error: unknown): void {
    this.done();
    if (this.mode === "unmarked") this.#held = { error };
    else this.sink.failure(error, this.tx, false);
  }
}

/** Thrown out of the reader: the session answers with `protocol-violation`. */
const stateCrossed = (): Error => new Error("a session state change does not fit its packet");

const undecodable = (index: number, field: Field | undefined): CodecFailure => ({
  kind: "codec",
  direction: "decode",
  index,
  ...(field === undefined ? {} : { type: `${field.typeId}` }),
  reason: "the value is not in the form its type needs",
});
