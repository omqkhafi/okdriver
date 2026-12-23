// The generated reader with the semantics of src/engines/postgres/core.ts on top: what each message
// means, copied from there so that the two differ only in who parses. Receive side only.
import type { ByteAllocator, Bytes, CodecFailure, CodecRegistry, Decoder, Field, RowMode, TxStatus, WireSink } from "../../../src/platform/contracts/index.ts";
import type { CancelKey, ServerError, UnsupportedAuth, UnsupportedCopy } from "../../../src/engines/postgres/core.ts";
import { PostgresBackendReader } from "../generated/postgres-backend.ts";

const txOf = (b: number): TxStatus => (b === 0x49 ? "idle" : b === 0x54 ? "in-transaction" : b === 0x45 ? "failed" : "unknown");
const NO_FIELDS: readonly Field[] = Object.freeze([]);
type Row = unknown[] | Record<string, unknown>;
type Base = new (bytes: ByteAllocator) => PostgresBackendReader<void, Row, Record<string, string>>;

/** The reader class is a parameter so that a planted one can stand in for the generated one. */
export function coreOn(base: Base = PostgresBackendReader as unknown as Base) {
  return class GeneratedPostgresCore extends base {
    starting = true;
    readonly params: Record<string, string> = {};
    key: CancelKey | null = null;
    fields: readonly Field[] = NO_FIELDS;
    cachedFields: readonly Field[] = NO_FIELDS;
    decoders: Decoder[] = [];
    /** The description being read: the hand-written core holds these in locals, so no holder object here. */
    pendingFields: Field[] = [];
    pendingDecoders: Decoder[] = [];
    description: Bytes | null = null;
    rows: unknown[] | null = null;
    affected: number | null = null;
    error: ServerError | CodecFailure | UnsupportedCopy | undefined;
    restarts = 0;
    endedAs: "committed" | "rolled-back" | undefined;
    tag = 0;
    savepoint = false;
    /** The column being decoded, for the failure that names it. */
    column = 0;
    mode: RowMode | undefined;
    readonly modes: RowMode[] = [];

    constructor(
      readonly sink: WireSink,
      bytes: ByteAllocator,
      readonly codecs: CodecRegistry,
    ) {
      super(bytes);
    }

    /** What `query` of the hand-written core records of a command in flight. */
    expect(mode: RowMode): void {
      if (this.mode === undefined) this.mode = mode;
      else this.modes.push(mode);
    }

    cancelKey(): CancelKey | null {
      return this.key;
    }

    protected onAuthentication(code: number): void {
      if (code !== 0) this.sink.failure({ kind: "unsupported-auth" } satisfies UnsupportedAuth, "unknown", true);
    }

    protected onBackendKeyData(pid: number, secret: number): void {
      this.key = { pid, secret };
    }

    protected onParameterStatus(b: Bytes, nameStart: number, nameEnd: number, valueStart: number, valueEnd: number): void {
      this.params[b.toString("utf8", nameStart, nameEnd)] = b.toString("utf8", valueStart, valueEnd);
    }

    protected onReadyForQuery(status: number): void {
      const tx = txOf(status);
      if (this.starting) {
        this.starting = false;
        this.sink.loggedIn({ version: this.params.server_version ?? "", params: this.params }, tx);
        return;
      }
      this.countEnd(tx);
      const error = this.error;
      const rows = this.rows ?? [];
      const fields = this.fields;
      const affectedRows = this.affected;
      this.error = undefined;
      this.rows = null;
      this.fields = NO_FIELDS;
      this.affected = null;
      this.mode = this.modes.length === 0 ? undefined : this.modes.shift();
      if (error !== undefined) this.sink.failure(error, tx, false);
      else this.sink.result({ fields, rows, affectedRows }, tx);
    }

    countEnd(tx: TxStatus): void {
      const tag = this.tag;
      this.tag = 0;
      if (tag === 1 || (tag === 2 && (tx === "idle" || !this.savepoint))) {
        this.restarts++;
        this.endedAs = tag === 1 ? "committed" : "rolled-back";
        this.savepoint = false;
      } else if (tx === "idle") this.savepoint = false;
    }

    protected cachedRowDescription(b: Bytes, s: number, e: number): boolean {
      const last = this.description;
      if (last === null || last.length !== e - s) return false;
      for (let i = 0; i < last.length; i++) if (last[i] !== b[s + i]) return false;
      this.fields = this.cachedFields;
      return true;
    }

    protected beginRowDescriptionFields(n: number): void {
      this.pendingFields = new Array(n);
      this.pendingDecoders = new Array(n);
    }

    protected itemRowDescriptionFields(_: void, i: number, b: Bytes, nameStart: number, nameEnd: number, typeOid: number): void {
      const field: Field = Object.freeze({ name: b.toString("utf8", nameStart, nameEnd), typeId: typeOid, format: "text", flags: 0 });
      this.pendingFields[i] = field;
      this.pendingDecoders[i] = this.codecs.decoder(field);
    }

    protected endRowDescriptionFields(_: void, b: Bytes, s: number, e: number): void {
      const copy = this.bytes.alloc(e - s);
      copy.set(b.subarray(s, e), 0);
      this.description = copy;
      this.fields = this.cachedFields = Object.freeze(this.pendingFields);
      this.decoders = this.pendingDecoders;
    }

    protected beginDataRowColumns(n: number): Row {
      return this.mode === "object" ? {} : new Array<unknown>(n);
    }

    protected itemDataRowColumns(row: Row, i: number, b: Bytes, start: number, length: number): void {
      this.column = i;
      const mode = this.mode as RowMode;
      let value: unknown = null;
      if (length >= 0) value = mode === "raw" ? b.toString("utf8", start, start + length) : (this.decoders[i] as Decoder)(b, start, start + length);
      if (mode === "object") setColumn(row as Record<string, unknown>, (this.fields[i] as Field).name, value);
      else (row as unknown[])[i] = value;
    }

    protected endDataRowColumns(row: Row): void {
      if (this.rows === null) this.rows = [row];
      else this.rows.push(row);
    }

    // The library's error can quote the cell, so it is not kept (ADR 068 decision 7).
    protected failedDataRowColumns(): void {
      const field = this.fields[this.column];
      this.error = { kind: "codec", direction: "decode", index: this.column, ...(field === undefined ? {} : { type: `OID ${field.typeId}` }), reason: "the value is not in the form its type needs" };
    }

    protected onCommandComplete(b: Bytes, tagStart: number, tagEnd: number): void {
      // The generated reader's range ends before the zero byte.
      const size = tagEnd - tagStart;
      if (size === 6 && b[tagStart + 2] === 0x4d) this.tag = 1;
      else if (size === 8 && b[tagStart] === 0x52) this.tag = 2;
      else if (size === 9 && b[tagStart] === 0x53 && b[tagStart + 1] === 0x41) this.savepoint = true;
      let p = tagEnd - 1;
      let value = 0;
      let scale = 1;
      while (p >= tagStart && (b[p] as number) >= 0x30 && (b[p] as number) <= 0x39) {
        value += ((b[p] as number) - 0x30) * scale;
        scale *= 10;
        p--;
      }
      this.affected = scale > 1 && p >= tagStart && b[p] === 0x20 ? value : null;
    }

    protected beginErrorResponseFields(): Record<string, string> {
      return {};
    }

    protected itemErrorResponseFields(out: Record<string, string>, b: Bytes, code: number, start: number, end: number): void {
      out[String.fromCharCode(code)] = b.toString("utf8", start, end);
    }

    protected endErrorResponseFields(f: Record<string, string>): void {
      const error: ServerError = { kind: "server", severity: f.V ?? f.S ?? "", code: f.C ?? "", message: f.M ?? "" };
      const fatal = error.severity === "FATAL" || error.severity === "PANIC";
      const held = this.error;
      if (!fatal && held !== undefined && held.kind === "copy" && held.direction === "in") return;
      this.error = error;
      if (this.starting || fatal) this.sink.failure(error, "unknown", true);
    }

    protected onCopyInResponse(): void {
      const refused: UnsupportedCopy = { kind: "copy", direction: "in" };
      this.error = refused;
      if (this.modes.length > 0) return this.sink.failure(refused, "unknown", true);
      const out = this.bytes.alloc(11);
      out.set([0x66, 0, 0, 0, 5, 0, 0x53, 0, 0, 0, 4], 0);
      this.sink.reply(out);
    }

    protected onCopyOutResponse(): void {
      this.error = { kind: "copy", direction: "out" };
    }
  };
}

export const GeneratedPostgresCore = coreOn();

/** A column named `__proto__` must stay a column. */
function setColumn(row: Record<string, unknown>, name: string, value: unknown): void {
  if (name === "__proto__") Object.defineProperty(row, name, { value, enumerable: true, writable: true, configurable: true });
  else row[name] = value;
}
