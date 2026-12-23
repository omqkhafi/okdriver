// The MySQL-protocol wire skeleton both engines use (ADR 045): handshake v10, empty-password login,
// text protocol. Parameters need COM_STMT_EXECUTE (ADR 035), which this skeleton does not have.
import type { ByteAllocator, Bytes, CodecFailure, Decoder, Field, Param, ResetMode, RowMode, SealedCredentials, TxStatus, WireCore, WireSink } from "../../platform/contracts/index.ts";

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
/** The entry type of the transaction state among that information. */
const TRACK_STATE = 5;
const MAX_PACKET = 0xffffff;
const NO_FIELDS: readonly Field[] = Object.freeze([]);
const NO_ROWS: unknown[] = [];
/** Run after the login and after a reset (ADR 063 decision 5). */
const PINS = ["SET NAMES utf8mb4", "SET time_zone='+00:00'"] as const;
/** Behind the pins where the server can track: the state of the transaction on every OK that changes it (ADR 067). */
const TRACK = "SET SESSION session_track_transaction_info='STATE'";
const TRACKED_PINS = [...PINS, TRACK] as const;
/** Sent behind the pins: reads them back, and asks which connection the statement ran on. */
const VERIFY = "SELECT @@character_set_client, @@character_set_connection, @@character_set_results, @@time_zone, CONNECTION_ID()";
const PINNED = [
  ["character_set_client", "utf8mb4"],
  ["character_set_connection", "utf8mb4"],
  ["character_set_results", "utf8mb4"],
  ["time_zone", "+00:00"],
] as const;

const u16 = (b: Uint8Array, o: number): number => (b[o] as number) | ((b[o + 1] as number) << 8);

/** A length-encoded integer. Returns the value and leaves the position behind it in `at`. */
let at = 0;
function lenenc(b: Uint8Array, o: number): number {
  const first = b[o] as number;
  if (first < 0xfb) {
    at = o + 1;
    return first;
  }
  const width = first === 0xfc ? 2 : first === 0xfd ? 3 : 8;
  let value = 0;
  for (let i = width; i > 0; i--) value = value * 256 + (b[o + i] as number);
  at = o + 1 + width;
  return value;
}

const text: Decoder = (b, s, e) => b.toString("utf8", s, e);
const number: Decoder = (b, s, e) => Number(b.toString("latin1", s, e));
const bigint: Decoder = (b, s, e) => BigInt(b.toString("latin1", s, e));
// The constructor, not `from`: `from` walks its argument as an iterable and allocates on the way (ADR 070).
const binary: Decoder = (b, s, e) => new Uint8Array(b.subarray(s, e));
const BY_TYPE: Record<number, Decoder> = { 1: number, 2: number, 3: number, 4: number, 5: number, 8: bigint, 9: number, 13: number };
/** String and blob column types: with the binary collation their value is bytes. */
const STRINGS = new Set([15, 249, 250, 251, 252, 253, 254, 255]);

type Step = "greeting" | "auth" | "pins" | "track" | "head" | "columns" | "rows" | "status";

export class MysqlFamilyCore implements WireCore {
  private step: Step = "greeting";
  // `#` below: bytes, rows and server errors of a statement in flight stay out of inspection output.
  #carry: Bytes | null = null;
  private threadId: number | null = null;
  private version = "";
  private tx: TxStatus = "unknown";
  private pin = 0;
  /** The server advertised the capability and has not refused the variable. */
  private tracking = false;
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
  /** How the next answers are read, oldest first. `verify` is the core's own read-back of the pins. */
  private mode: RowMode | "verify" | undefined;
  private readonly modes: (RowMode | "verify")[] = [];
  private ready = false;

  constructor(
    private readonly sink: WireSink,
    private readonly bytes: ByteAllocator,
    private readonly credentials: SealedCredentials,
    private readonly profile: Profile,
  ) {}

  /** The server speaks first. */
  start(): null {
    return null;
  }

  private packet(sequence: number, length: number): Bytes {
    if (length >= MAX_PACKET) throw { kind: "codec", direction: "encode", reason: "a packet of 16 MiB or more is not supported" } satisfies CodecFailure;
    const out = this.bytes.alloc(4 + length);
    out[0] = length;
    out[1] = length >>> 8;
    out[2] = length >>> 16;
    out[3] = sequence;
    return out;
  }

  private command(code: number, argument = ""): Bytes {
    const out = this.packet(0, 1 + this.bytes.byteLength(argument));
    out[4] = code;
    if (argument !== "") out.write(argument, 5);
    return out;
  }

  private expect(mode: RowMode | "verify"): void {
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
    }
    for (const sql of this.tracking ? TRACKED_PINS : PINS) steps.push(this.query(sql, [], "array"));
    this.expect("verify");
    steps.push(this.command(0x03, VERIFY));
    return steps;
  }

  terminate(): Bytes {
    return this.command(0x01);
  }

  /** The greeting's connection id, never CONNECTION_ID() (FS-24). */
  cancelKey(): number | null {
    return this.threadId;
  }

  receive(buf: Bytes, start: number, end: number): void {
    const carried = this.#carry;
    if (carried !== null) {
      const joined = this.bytes.alloc(carried.length + end - start);
      joined.set(carried, 0);
      joined.set(buf.subarray(start, end), carried.length);
      this.#carry = null;
      buf = joined;
      start = 0;
      end = joined.length;
    }
    let off = start;
    while (end - off >= 4) {
      const length = (buf[off] as number) | ((buf[off + 1] as number) << 8) | ((buf[off + 2] as number) << 16);
      if (length >= MAX_PACKET) throw new Error("a split packet is not supported");
      const next = off + 4 + length;
      if (next > end) break;
      this.read(buf, off + 4, next, buf[off + 3] as number);
      off = next;
    }
    if (off < end) {
      const rest = this.bytes.alloc(end - off);
      rest.set(buf.subarray(off, end), 0);
      this.#carry = rest;
    }
  }

  private serverError(b: Bytes, s: number, e: number): ServerError {
    const marked = b[s + 3] === 0x23; // '#'
    return { kind: "server", errno: u16(b, s + 1), sqlState: marked ? b.toString("latin1", s + 4, s + 9) : "", message: b.toString("utf8", s + (marked ? 9 : 3), e) };
  }

  private read(b: Bytes, s: number, e: number, sequence: number): void {
    switch (this.step) {
      case "greeting":
        return this.greeting(b, s, e, sequence);
      case "auth":
        return this.auth(b, s, e, sequence);
      case "pins":
        if (b[s] === 0xff) return this.sink.failure(this.serverError(b, s, e), "unknown", true);
        this.status(b, s, e);
        return this.nextPin();
      case "track":
        // A server or a proxy that refuses it leaves the status flags: detection is as without it.
        if (b[s] === 0xff) this.tracking = false;
        else this.status(b, s, e);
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

  private greeting(b: Bytes, s: number, e: number, sequence: number): void {
    if (b[s] === 0xff) return this.sink.failure(this.serverError(b, s, e), "unknown", true);
    if (b[s] !== 10) throw new Error("unknown handshake version");
    const z = b.indexOf(0, s + 1);
    this.version = b.toString("latin1", s + 1, z);
    this.threadId = ((b[z + 1] as number) | ((b[z + 2] as number) << 8) | ((b[z + 3] as number) << 16) | ((b[z + 4] as number) << 24)) >>> 0;
    // The capability flags: the low half behind the first challenge, the high half behind the status.
    this.tracking = z + 21 <= e && (u16(b, z + 19) & (SESSION_TRACK >>> 16)) !== 0;
    const { user, database } = this.credentials;
    const password = this.credentials.password();
    if (password !== undefined && password !== "") return this.sink.failure({ kind: "unsupported-auth" } satisfies Unsupported, "unknown", true);
    const flags = LONG_PASSWORD | PROTOCOL_41 | TRANSACTIONS | SECURE_CONNECTION | PLUGIN_AUTH | DEPRECATE_EOF | (database === undefined ? 0 : CONNECT_WITH_DB) | (this.tracking ? SESSION_TRACK : 0);
    const plugin = "mysql_native_password";
    const names = this.bytes.byteLength(user) + 1 + (database === undefined ? 0 : this.bytes.byteLength(database) + 1);
    const out = this.packet(sequence + 1, 32 + names + 1 + plugin.length + 1);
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

  private auth(b: Bytes, s: number, e: number, sequence: number): void {
    const kind = b[s] as number;
    if (kind === 0x00) {
      this.status(b, s, e);
      this.step = "pins";
      return this.nextPin();
    }
    if (kind === 0xff) return this.sink.failure(this.serverError(b, s, e), "unknown", true);
    // AuthSwitchRequest: the empty answer for an empty password. AuthMoreData 3: OK follows.
    if (kind === 0xfe) return this.sink.reply(this.packet(sequence + 1, 0));
    if (kind === 0x01 && b[s + 1] === 3) return;
    this.sink.failure({ kind: "unsupported-auth" } satisfies Unsupported, "unknown", true);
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
    // Through a proxy that answers from its backend the two ids differ; the engine reads them in `pooler`.
    const params = { greetingConnectionId: String(this.threadId), connectionId: String((row as unknown[])[4]) };
    this.sink.loggedIn({ version: this.version, params }, this.tx);
  }

  /** The status flags of an OK packet: affected rows, last insert id, then the flags. */
  private status(b: Uint8Array, s: number, e: number): number {
    const affected = lenenc(b, s + 1);
    lenenc(b, at);
    const flags = u16(b, at);
    this.tx = flags & 1 ? "in-transaction" : "idle";
    // Behind the flags: the warning count, then the message and the state changes.
    if (this.tracking && flags & STATE_CHANGED) this.track(b, at + 4, e);
    return affected;
  }

  /**
   * The transaction state is eight characters: `T` or `I` for an open one, then what it has done so
   * far. That is only added to while the transaction lasts, so a flag that went away with a transaction
   * still open means a new one. The server sends the state only when it differs from the last one sent:
   * a new transaction with the same flags is not seen (ADR 067).
   */
  private track(b: Uint8Array, o: number, e: number): void {
    const message = lenenc(b, o);
    o = at + message;
    if (o >= e) return;
    const total = lenenc(b, o);
    o = at;
    for (const end = o + total; o < end; ) {
      const type = b[o];
      const length = lenenc(b, o + 1);
      o = at + length;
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
    if (kind === 0x00) return this.answer(NO_FIELDS, NO_ROWS.slice(), this.status(b, s, e));
    if (kind === 0xff) return this.refused(this.serverError(b, s, e));
    this.columns = lenenc(b, s);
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
      let p = s;
      let name = "";
      for (let k = 0; k < 6; k++) {
        const length = lenenc(b, p);
        if (k === 4) name = b.toString("utf8", at, at + length);
        p = at + length;
      }
      const charset = u16(b, p + 1);
      const type = b[p + 7] as number;
      const field: Field = Object.freeze({ name, typeId: type, format: "text", flags: u16(b, p + 8) });
      this.fields[i] = field;
      this.decoders[i] = BY_TYPE[type] ?? (charset === 63 && STRINGS.has(type) ? binary : text);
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

  private row(b: Bytes, s: number, e: number): void {
    const kind = b[s] as number;
    if (kind === 0xfe && e - s < MAX_PACKET) {
      this.status(b, s, e);
      return this.decodeError === undefined ? this.answer(this.cached, this.#rows ?? [], null) : this.failed(this.decodeError);
    }
    if (kind === 0xff) return this.refused(this.serverError(b, s, e));
    const mode = this.mode as RowMode;
    const n = this.columns;
    let row: unknown[] | Record<string, unknown>;
    row = mode === "object" ? {} : new Array<unknown>(n);
    let p = s;
    for (let i = 0; i < n; i++) {
      let value: unknown = null;
      if (b[p] === 0xfb) p++;
      else {
        const length = lenenc(b, p);
        const from = at;
        p = from + length;
        try {
          value = mode === "raw" ? (this.decoders[i] === binary ? binary(b, from, p) : b.toString("utf8", from, p)) : (this.decoders[i] as Decoder)(b, from, p);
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
    const verify = this.mode === "verify";
    this.done();
    if (verify) return this.verified(rows);
    this.sink.result({ fields, rows, affectedRows }, this.tx);
  }

  /**
   * An ERR packet carries no status flags, and the server may have rolled the transaction back. So the
   * server is asked, with a ping, before the error is reported. With commands written behind, the ping's
   * answer would come after theirs: the status is unknown until the next of them answers.
   */
  private refused(error: ServerError): void {
    if (this.modes.length > 0) {
      this.done();
      return this.sink.failure(error, "unknown", false);
    }
    this.#refusal = error;
    this.step = "status";
    this.sink.reply(this.command(0x0e));
  }

  private asked(b: Bytes, s: number, e: number): void {
    if (b[s] === 0x00) this.status(b, s, e);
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
