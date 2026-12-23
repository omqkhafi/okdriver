import type { CodecRegistry, Column, Decoder, ObservedTx, Param, WireCore, WireSink } from "../../platform/contracts/index.ts";

export interface PgServerError {
  readonly kind: "server";
  readonly severity: string;
  readonly code: string;
  readonly message: string;
  readonly detail: string | undefined;
}
export interface PgUnsupportedAuth {
  readonly kind: "unsupported-auth";
  readonly authCode: number;
}

function txOf(b: number): ObservedTx {
  return b === 0x49 /* I */ ? "idle" : b === 0x54 /* T */ ? "in-tx" : b === 0x45 /* E */ ? "failed" : "unknown";
}

const NO_COLUMNS: readonly string[] = Object.freeze([]);

/** PostgreSQL protocol 3.0, extended query only. Sans-IO. */
export class PgCore implements WireCore {
  private starting = true;
  private carry: Buffer | null = null;
  private params: Record<string, string> = {};
  private names: readonly string[] = NO_COLUMNS;
  private cachedNames: readonly string[] = NO_COLUMNS;
  private decoders: Decoder[] = [];
  /** The last RowDescription body. The same bytes again reuse its names and decoders. */
  private description: Buffer | null = null;
  private rows: unknown[][] | null = null;
  private affected: number | null = null;
  private err: PgServerError | Error | undefined;

  constructor(
    private readonly sink: WireSink,
    private readonly codecs: CodecRegistry,
  ) {}

  startup(user: string, database: string): Buffer {
    const body = `user\0${user}\0database\0${database}\0client_encoding\0UTF8\0\0`;
    const out = Buffer.allocUnsafe(8 + Buffer.byteLength(body));
    out.writeUInt32BE(out.length, 0);
    out.writeUInt32BE(196608, 4);
    out.write(body, 8);
    return out;
  }

  /** Parse, Bind, Describe, Execute, Sync in one exactly sized Buffer from the runtime's pool. */
  query(sql: string, params: readonly Param[]): Buffer {
    const n = params.length;
    let values: (string | Uint8Array | null)[] | undefined;
    let valueBytes = 0;
    let first: string | Uint8Array | null = null;
    let firstLen = 0;
    if (n > 1) values = new Array(n);
    for (let i = 0; i < n; i++) {
      const p = params[i] as Param;
      let v: string | Uint8Array | null;
      if (p === null) v = null;
      else
        switch (typeof p) {
          case "bigint": v = p.toString(); break;
          case "number": v = String(p); break;
          case "string": v = p; break;
          case "boolean": v = p ? "t" : "f"; break;
          default: {
            if (!(p instanceof Uint8Array)) throw new TypeError("PostgreSQL parameter must be a primitive, bytes or null");
            v = p;
          }
        }
      const len = v === null ? 0 : typeof v === "string" ? Buffer.byteLength(v) : v.length;
      valueBytes += len;
      if (values === undefined) {
        first = v;
        firstLen = len;
      } else values[i] = v;
    }
    const sqlLen = Buffer.byteLength(sql);
    const parseLen = 8 + sqlLen; // length word, name, sql and its zero, parameter count
    const bindLen = 14 + 6 * n + valueBytes;
    const out = Buffer.allocUnsafe(1 + parseLen + 1 + bindLen + 7 + 10 + 5);
    let o = 0;
    out[o++] = 0x50; // P, unnamed statement; the server decides parameter types (ADR 015)
    o = out.writeUInt32BE(parseLen, o);
    out[o++] = 0;
    o += out.write(sql, o);
    out[o++] = 0;
    out[o++] = 0;
    out[o++] = 0;
    out[o++] = 0x42; // B, unnamed portal and statement
    o = out.writeUInt32BE(bindLen, o);
    out[o++] = 0;
    out[o++] = 0;
    o = out.writeUInt16BE(n, o);
    for (let i = 0; i < n; i++) o = out.writeUInt16BE(params[i] instanceof Uint8Array ? 1 : 0, o);
    o = out.writeUInt16BE(n, o);
    for (let i = 0; i < n; i++) {
      const v = values === undefined ? first : (values[i] as string | Uint8Array | null);
      if (v === null) {
        o = out.writeUInt32BE(0xffffffff, o);
        continue;
      }
      if (typeof v === "string") {
        const len = values === undefined ? firstLen : Buffer.byteLength(v);
        o = out.writeUInt32BE(len, o);
        o += out.write(v, o);
      } else {
        o = out.writeUInt32BE(v.length, o);
        out.set(v, o);
        o += v.length;
      }
    }
    o = out.writeUInt16BE(1, o); // one result format code
    o = out.writeUInt16BE(0, o); // text
    out[o++] = 0x44; o = out.writeUInt32BE(6, o); out[o++] = 0x50; out[o++] = 0; // Describe portal
    out[o++] = 0x45; o = out.writeUInt32BE(9, o); out[o++] = 0; o = out.writeUInt32BE(0, o); // Execute, no limit
    out[o++] = 0x53; out.writeUInt32BE(4, o); // Sync
    return out;
  }

  terminate(): Buffer {
    return Buffer.from([0x58, 0, 0, 0, 4]);
  }

  receive(chunk: Buffer): void {
    const b = this.carry === null ? chunk : Buffer.concat([this.carry, chunk]);
    let off = 0;
    while (b.length - off >= 5) {
      const len = b.readUInt32BE(off + 1);
      const end = off + 1 + len;
      if (end > b.length) break;
      this.message(b[off] as number, b, off + 5, end);
      off = end;
    }
    this.carry = off < b.length ? Buffer.from(b.subarray(off)) : null;
  }

  private message(type: number, b: Buffer, s: number, e: number): void {
    switch (type) {
      case 0x44: { // D DataRow
        const n = b.readUInt16BE(s);
        let p = s + 2;
        const row: unknown[] = new Array(n);
        // A decoder that throws must fail its own statement, not the socket's data handler.
        try {
          for (let i = 0; i < n; i++) {
            const l = b.readInt32BE(p);
            p += 4;
            if (l < 0) row[i] = null;
            else {
              row[i] = (this.decoders[i] as Decoder)(b, p, p + l);
              p += l;
            }
          }
        } catch (e) {
          this.err = e instanceof Error ? e : new Error(String(e));
          return;
        }
        // `[row]` holds one row exactly; a push into an empty array reserves room for seventeen.
        if (this.rows === null) this.rows = [row];
        else this.rows.push(row);
        return;
      }
      case 0x54: // T RowDescription
        if (this.description !== null && this.description.length === e - s && this.description.compare(b, s, e) === 0) this.names = this.cachedNames;
        else this.describe(b, s, e);
        return;
      case 0x43: { // C CommandComplete: the trailing number of the tag, read in place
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
      case 0x5a: { // Z ReadyForQuery
        const tx = txOf(b[s] as number);
        if (this.starting) {
          this.starting = false;
          this.sink.ready({ version: this.params.server_version ?? "", params: this.params, observedTx: tx });
          return;
        }
        const err = this.err;
        const rows = this.rows ?? [];
        const names = this.names;
        const affected = this.affected;
        this.err = undefined;
        this.rows = null;
        this.names = NO_COLUMNS;
        this.affected = null;
        if (err !== undefined) this.sink.failure(err, tx, false);
        else this.sink.result(names, rows, affected, tx);
        return;
      }
      case 0x45: { // E ErrorResponse
        const f = parseFields(b, s, e);
        this.err = { kind: "server", severity: f.S ?? "", code: f.C ?? "", message: f.M ?? "", detail: f.D };
        if (this.starting) this.sink.failure(this.err, "unknown", true);
        return;
      }
      case 0x52: { // R authentication
        const code = b.readUInt32BE(s);
        if (code !== 0) this.sink.failure({ kind: "unsupported-auth", authCode: code } satisfies PgUnsupportedAuth, "unknown", true);
        return;
      }
      case 0x53: { // S ParameterStatus
        const z = b.indexOf(0, s);
        this.params[b.toString("utf8", s, z)] = b.toString("utf8", z + 1, e - 1);
        return;
      }
      default: // 1 2 3 t n N K I s and anything else the skeleton does not need
        return;
    }
  }

  private describe(b: Buffer, s: number, e: number): void {
    const n = b.readUInt16BE(s);
    let p = s + 2;
    const names: string[] = new Array(n);
    const decoders: Decoder[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const z = b.indexOf(0, p);
      names[i] = b.toString("utf8", p, z);
      const column: Column = { name: names[i] as string, type: b.readUInt32BE(z + 7), flags: 0 };
      decoders[i] = this.codecs.decoder(column);
      p = z + 19;
    }
    this.description = Buffer.from(b.subarray(s, e));
    this.names = this.cachedNames = names;
    this.decoders = decoders;
  }
}

function parseFields(b: Buffer, s: number, e: number): Record<string, string> {
  const out: Record<string, string> = {};
  let p = s;
  while (p < e && b[p] !== 0) {
    const code = String.fromCharCode(b[p] as number);
    const z = b.indexOf(0, p + 1);
    out[code] = b.toString("utf8", p + 1, z);
    p = z + 1;
  }
  return out;
}
