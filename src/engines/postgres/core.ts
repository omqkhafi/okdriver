// PostgreSQL protocol 3.0, extended query with the unnamed statement in one flight (ADR 051). Sans-IO.
// The request is one buffer of exact size; the reply is read in place.
import type { ByteAllocator, Bytes, CodecFailure, CodecRegistry, Decoder, Field, Param, ResetMode, RowMode, SealedCredentials, TxStatus, WireCore, WireSink } from "../../platform/contracts/index.ts";

export interface ServerError {
  readonly kind: "server";
  readonly severity: string;
  readonly code: string;
  readonly message: string;
}
/** COPY has no API yet: the copy is refused. `out` ran on the server, so its effects stand. */
export interface UnsupportedCopy {
  readonly kind: "copy";
  readonly direction: "in" | "out";
}
export interface UnsupportedAuth {
  readonly kind: "unsupported-auth";
}
export interface CancelKey {
  readonly pid: number;
  readonly secret: number;
}

const u16 = (b: Uint8Array, o: number): number => ((b[o] as number) << 8) | (b[o + 1] as number);
const i32 = (b: Uint8Array, o: number): number => ((b[o] as number) << 24) | ((b[o + 1] as number) << 16) | ((b[o + 2] as number) << 8) | (b[o + 3] as number);
function put16(b: Uint8Array, o: number, v: number): number {
  b[o] = v >>> 8;
  b[o + 1] = v;
  return o + 2;
}
export function put32(b: Uint8Array, o: number, v: number): number {
  b[o] = v >>> 24;
  b[o + 1] = v >>> 16;
  b[o + 2] = v >>> 8;
  b[o + 3] = v;
  return o + 4;
}

const txOf = (b: number): TxStatus => (b === 0x49 ? "idle" : b === 0x54 ? "in-transaction" : b === 0x45 ? "failed" : "unknown");

const NO_FIELDS: readonly Field[] = Object.freeze([]);
const NO_PARAMS: readonly Param[] = Object.freeze([]);

/** 16 bytes: length, the request code, the process id and the secret of the backend. */
export function cancelRequest(bytes: ByteAllocator, key: CancelKey): Bytes {
  const out = bytes.alloc(16);
  put32(out, 0, 16);
  put32(out, 4, 80877102);
  put32(out, 8, key.pid);
  put32(out, 12, key.secret);
  return out;
}

// Apart from `encode` and `row`, which are on the query path: what only a failure needs is not in them.
const unencodable = (index: number, value: unknown): CodecFailure => ({ kind: "codec", direction: "encode", index: index + 1, type: typeof value, reason: "a parameter must be a primitive, bytes or null" });
const undecodable = (index: number, field: Field | undefined): CodecFailure => ({
  kind: "codec",
  direction: "decode",
  index,
  ...(field === undefined ? {} : { type: `OID ${field.typeId}` }),
  reason: "the value is not in the form its type needs",
});

export class PostgresCore implements WireCore {
  private starting = true;
  // `#` below: bytes, rows and server errors of a statement in flight stay out of inspection output.
  #carry: Bytes | null = null;
  private readonly params: Record<string, string> = {};
  /** A credential: `#` keeps it out of inspection output. */
  #key: CancelKey | null = null;
  private fields: readonly Field[] = NO_FIELDS;
  private cachedFields: readonly Field[] = NO_FIELDS;
  private decoders: Decoder[] = [];
  /** The last RowDescription body. The same bytes again reuse its fields and decoders (rule 6). */
  private description: Bytes | null = null;
  #rows: unknown[] | null = null;
  private affected: number | null = null;
  #error: ServerError | CodecFailure | UnsupportedCopy | undefined;
  /** Ends by the server's command tags (ADR 067): `transaction()` compares the count with its own. */
  restarts = 0;
  endedAs: "committed" | "rolled-back" | undefined;
  /** The tag of the reply being read: 1 COMMIT, 2 ROLLBACK. */
  private tag = 0;
  /** A SAVEPOINT tag in this transaction: then `ROLLBACK` may be `ROLLBACK TO SAVEPOINT`. */
  private savepoint = false;
  /** Row modes of the commands in flight, oldest in its own field (rule 7). */
  private mode: RowMode | undefined;
  private readonly modes: RowMode[] = [];

  constructor(
    private readonly sink: WireSink,
    private readonly bytes: ByteAllocator,
    private readonly credentials: SealedCredentials,
    private readonly codecs: CodecRegistry,
  ) {}

  start(): Bytes {
    const database = this.credentials.database ?? this.credentials.user;
    const body = `user\0${this.credentials.user}\0database\0${database}\0client_encoding\0UTF8\0\0`;
    const out = this.bytes.alloc(8 + this.bytes.byteLength(body));
    put32(out, 0, out.length);
    put32(out, 4, 196608);
    out.write(body, 8);
    return out;
  }

  query(sql: string, params: readonly Param[], mode: RowMode): Bytes {
    const out = this.encode(sql, params);
    if (this.mode === undefined) this.mode = mode;
    else this.modes.push(mode);
    return out;
  }

  /** Parse, Bind, Describe, Execute, Sync. */
  private encode(sql: string, params: readonly Param[]): Bytes {
    const n = params.length;
    const size = this.bytes;
    let values: (string | Uint8Array | null)[] | undefined;
    let first: string | Uint8Array | null = null;
    let firstLength = 0;
    let valueBytes = 0;
    if (n > 1) values = new Array(n);
    for (let i = 0; i < n; i++) {
      const p = params[i] as Param;
      let v: string | Uint8Array | null;
      if (p === null) v = null;
      else if (typeof p === "string") v = p;
      else if (typeof p === "bigint" || typeof p === "number") v = String(p);
      else if (typeof p === "boolean") v = p ? "t" : "f";
      else if (p instanceof Uint8Array) v = p;
      else throw unencodable(i, p);
      const length = v === null ? 0 : typeof v === "string" ? size.byteLength(v) : v.length;
      valueBytes += length;
      if (values === undefined) {
        first = v;
        firstLength = length;
      } else values[i] = v;
    }
    if (n > 65535) throw { kind: "codec", direction: "encode", reason: "more than 65535 parameters" } satisfies CodecFailure;
    const parseLength = 8 + size.byteLength(sql);
    const bindLength = 14 + 6 * n + valueBytes;
    const out = size.alloc(1 + parseLength + 1 + bindLength + 7 + 10 + 5);
    let o = 0;
    out[o++] = 0x50; // Parse: unnamed; the server decides parameter types (ADR 015)
    o = put32(out, o, parseLength);
    out[o++] = 0;
    o += out.write(sql, o);
    out[o++] = 0;
    o = put16(out, o, 0);
    out[o++] = 0x42; // Bind
    o = put32(out, o, bindLength);
    out[o++] = 0;
    out[o++] = 0;
    o = put16(out, o, n);
    for (let i = 0; i < n; i++) o = put16(out, o, params[i] instanceof Uint8Array ? 1 : 0);
    o = put16(out, o, n);
    for (let i = 0; i < n; i++) {
      const v = values === undefined ? first : (values[i] as string | Uint8Array | null);
      if (v === null) {
        o = put32(out, o, -1);
      } else if (typeof v === "string") {
        o = put32(out, o, values === undefined ? firstLength : size.byteLength(v));
        o += out.write(v, o);
      } else {
        o = put32(out, o, v.length);
        out.set(v, o);
        o += v.length;
      }
    }
    o = put16(out, o, 1);
    o = put16(out, o, 0); // results in text
    out[o++] = 0x44; // Describe portal
    o = put32(out, o, 6);
    out[o++] = 0x50;
    out[o++] = 0;
    out[o++] = 0x45; // Execute, no row limit
    o = put32(out, o, 9);
    out[o++] = 0;
    o = put32(out, o, 0);
    out[o++] = 0x53; // Sync
    put32(out, o, 4);
    return out;
  }

  /** A bare Sync, answered by ReadyForQuery. */
  ping(): Bytes {
    const out = this.bytes.alloc(5);
    out[0] = 0x53;
    put32(out, 1, 4);
    if (this.mode === undefined) this.mode = "array";
    else this.modes.push("array");
    return out;
  }

  /** DISCARD ALL cannot run in a transaction block, so it follows ROLLBACK with its own Sync (ADR 064). */
  release(reset: ResetMode, rollback: boolean): readonly Bytes[] {
    const steps: Bytes[] = [];
    if (rollback) steps.push(this.query("ROLLBACK", NO_PARAMS, "array"));
    if (reset === "all") steps.push(this.query("DISCARD ALL", NO_PARAMS, "array"));
    return steps;
  }

  terminate(): Bytes {
    const out = this.bytes.alloc(5);
    out[0] = 0x58;
    put32(out, 1, 4);
    return out;
  }

  cancelKey(): CancelKey | null {
    return this.#key;
  }

  receive(buf: Bytes, start: number, end: number): void {
    const carried = this.#carry;
    if (carried !== null) {
      // A message split across reads: join it once.
      const joined = this.bytes.alloc(carried.length + end - start);
      joined.set(carried, 0);
      joined.set(buf.subarray(start, end), carried.length);
      this.#carry = null;
      buf = joined;
      start = 0;
      end = joined.length;
    }
    let off = start;
    while (end - off >= 5) {
      const length = i32(buf, off + 1);
      if (length < 4) throw new Error("bad message length");
      const next = off + 1 + length;
      if (next > end) break;
      this.message(buf[off] as number, buf, off + 5, next);
      off = next;
    }
    if (off < end) {
      const rest = this.bytes.alloc(end - off);
      rest.set(buf.subarray(off, end), 0);
      this.#carry = rest;
    }
  }

  private message(type: number, b: Bytes, s: number, e: number): void {
    switch (type) {
      case 0x44: // DataRow
        return this.row(b, s);
      case 0x54: // RowDescription
        if (this.same(b, s, e)) this.fields = this.cachedFields;
        else this.describe(b, s, e);
        return;
      case 0x43: { // CommandComplete: the tag's words and trailing number, read in place
        // "COMMIT\0" (not "COPY n\0"), "ROLLBACK\0" and "SAVEPOINT\0" (not "SELECT n\0"), by length first.
        const size = e - s;
        if (size === 7 && b[s + 2] === 0x4d) this.tag = 1;
        else if (size === 9 && b[s] === 0x52) this.tag = 2;
        else if (size === 10 && b[s] === 0x53 && b[s + 1] === 0x41) this.savepoint = true;
        let p = e - 2;
        let value = 0;
        let scale = 1;
        while (p >= s && (b[p] as number) >= 0x30 && (b[p] as number) <= 0x39) {
          value += ((b[p] as number) - 0x30) * scale;
          scale *= 10;
          p--;
        }
        this.affected = scale > 1 && p >= s && b[p] === 0x20 ? value : null;
        return;
      }
      case 0x5a: // ReadyForQuery
        return this.ready(txOf(b[s] as number));
      case 0x45: { // ErrorResponse
        const f = errorFields(b, s, e);
        const error: ServerError = { kind: "server", severity: f.V ?? f.S ?? "", code: f.C ?? "", message: f.M ?? "" };
        const fatal = error.severity === "FATAL" || error.severity === "PANIC";
        // The answer to CopyFail: the refusal is what the caller is told.
        const held = this.#error;
        if (!fatal && held !== undefined && held.kind === "copy" && held.direction === "in") return;
        this.#error = error;
        // After FATAL the server closes and no ReadyForQuery follows.
        if (this.starting || fatal) this.sink.failure(error, "unknown", true);
        return;
      }
      case 0x52: // Authentication: trust only in this skeleton
        if (i32(b, s) !== 0) this.sink.failure({ kind: "unsupported-auth" } satisfies UnsupportedAuth, "unknown", true);
        return;
      case 0x4b: // BackendKeyData: the only source of the cancel key
        this.#key = { pid: i32(b, s), secret: i32(b, s + 4) };
        return;
      case 0x53: { // ParameterStatus
        const z = b.indexOf(0, s);
        this.params[b.toString("utf8", s, z)] = b.toString("utf8", z + 1, e - 1);
        return;
      }
      case 0x47: // CopyInResponse
        return this.refuseCopyIn();
      case 0x48: // CopyOutResponse: the data is read and dropped, and the statement is refused
        this.#error = { kind: "copy", direction: "out" };
        return;
      default:
        return;
    }
  }

  /**
   * The server reads the copy stream now and ignores the Sync already sent, so CopyFail needs a Sync
   * behind it. A command written behind the COPY was read as part of that stream: the server drops it
   * and answers are no longer in step, so the connection is discarded.
   */
  private refuseCopyIn(): void {
    const refused: UnsupportedCopy = { kind: "copy", direction: "in" };
    this.#error = refused;
    if (this.modes.length > 0) return this.sink.failure(refused, "unknown", true);
    const out = this.bytes.alloc(11);
    out[0] = 0x66; // CopyFail with an empty reason
    put32(out, 1, 5);
    out[5] = 0;
    out[6] = 0x53; // Sync
    put32(out, 7, 4);
    this.sink.reply(out);
  }

  /**
   * A COMMIT tag is an end of the transaction, also when the server says one is open again (AND CHAIN).
   * ROLLBACK is also the tag of ROLLBACK TO SAVEPOINT, which ends nothing: with a savepoint in the
   * transaction and one still open, it is not counted.
   */
  private countEnd(tx: TxStatus): void {
    const tag = this.tag;
    this.tag = 0;
    if (tag === 1 || (tag === 2 && (tx === "idle" || !this.savepoint))) {
      this.restarts++;
      this.endedAs = tag === 1 ? "committed" : "rolled-back";
      this.savepoint = false;
    } else if (tx === "idle") this.savepoint = false;
  }

  private ready(tx: TxStatus): void {
    if (this.starting) {
      this.starting = false;
      this.sink.loggedIn({ version: this.params.server_version ?? "", params: this.params }, tx);
      return;
    }
    this.countEnd(tx);
    const error = this.#error;
    const rows = this.#rows ?? [];
    const fields = this.fields;
    const affectedRows = this.affected;
    this.#error = undefined;
    this.#rows = null;
    this.fields = NO_FIELDS;
    this.affected = null;
    this.mode = this.modes.length === 0 ? undefined : this.modes.shift();
    if (error !== undefined) this.sink.failure(error, tx, false);
    else this.sink.result({ fields, rows, affectedRows }, tx);
  }

  private row(b: Bytes, s: number): void {
    const n = u16(b, s);
    const mode = this.mode as RowMode;
    const fields = this.fields;
    let p = s + 2;
    let row: unknown[] | Record<string, unknown>;
    row = mode === "object" ? {} : new Array<unknown>(n);
    // A decoder that throws fails its own statement, not the socket's data handler.
    let i = 0;
    try {
      for (; i < n; i++) {
        const length = i32(b, p);
        p += 4;
        let value: unknown = null;
        if (length >= 0) {
          value = mode === "raw" ? b.toString("utf8", p, p + length) : (this.decoders[i] as Decoder)(b, p, p + length);
          p += length;
        }
        if (mode === "object") setColumn(row as Record<string, unknown>, (fields[i] as Field).name, value);
        else (row as unknown[])[i] = value;
      }
    } catch {
      this.#error = undecodable(i, fields[i]);
      return;
    }
    // `[row]` holds one row exactly; a push into an empty array reserves room for seventeen.
    if (this.#rows === null) this.#rows = [row];
    else this.#rows.push(row);
  }

  private same(b: Bytes, s: number, e: number): boolean {
    const last = this.description;
    if (last === null || last.length !== e - s) return false;
    for (let i = 0; i < last.length; i++) if (last[i] !== b[s + i]) return false;
    return true;
  }

  private describe(b: Bytes, s: number, e: number): void {
    const n = u16(b, s);
    let p = s + 2;
    const fields: Field[] = new Array(n);
    const decoders: Decoder[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const z = b.indexOf(0, p);
      const field: Field = Object.freeze({ name: b.toString("utf8", p, z), typeId: i32(b, z + 7) >>> 0, format: "text", flags: 0 });
      fields[i] = field;
      decoders[i] = this.codecs.decoder(field);
      p = z + 19;
    }
    const copy = this.bytes.alloc(e - s);
    copy.set(b.subarray(s, e), 0);
    this.description = copy;
    this.fields = this.cachedFields = Object.freeze(fields);
    this.decoders = decoders;
  }
}

/** A column named `__proto__` must stay a column. */
function setColumn(row: Record<string, unknown>, name: string, value: unknown): void {
  if (name === "__proto__") Object.defineProperty(row, name, { value, enumerable: true, writable: true, configurable: true });
  else row[name] = value;
}

function errorFields(b: Bytes, s: number, e: number): Record<string, string> {
  const out: Record<string, string> = {};
  let p = s;
  while (p < e && b[p] !== 0) {
    const z = b.indexOf(0, p + 1);
    out[String.fromCharCode(b[p] as number)] = b.toString("utf8", p + 1, z);
    p = z + 1;
  }
  return out;
}
