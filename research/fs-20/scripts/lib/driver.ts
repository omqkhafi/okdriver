// The statement layer under test (written for FS-20, not the FS-06 client): naming schemes, a per-connection LRU statement cache bounded by
// count and by bytes of SQL text, the fallback on 26000 / 42P05, and a typed error inside a transaction block. It sits on the FS-06 PgConn and wire encoders.
import { createHash, randomBytes } from 'node:crypto';
import { PgConn, type Timed } from './client.ts';
import { parse, bind, describe, execute, sync, closeMsg, query, u8, decodeError, decodeRowDescription, readCString } from './wire.ts';

/** U (unnamed always) is a control added after the recorded runs; it is not a naming scheme of the study. */
export type Scheme = 'N0' | 'N1' | 'N2' | 'N3' | 'U';
export interface Policy {
  scheme: Scheme;
  /** On 26000 / 42P05 outside a transaction block: run once unnamed. Inside one: typed error, never a retry. */
  fallback: boolean;
  /** LRU caps per connection. Infinity = unbounded. */
  maxStmts: number;
  maxBytes: number;
}
export const UNBOUNDED = { maxStmts: Infinity, maxBytes: Infinity };

const sha24 = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 24);

/** N0 per-process counter (okm_<n>); N1 hash of text + OIDs; N2 random per-connection prefix + hash; N3 random per-connection prefix + per-connection counter. */
export class Namer {
  readonly prefix = randomBytes(8).toString('hex'); // 64 bits
  private n = 0;
  constructor(readonly scheme: Scheme, private processCounter: { n: number }) {}
  name(sql: string, oids: number[]): string {
    switch (this.scheme) {
      case 'N0': return `okm_${++this.processCounter.n}`;
      case 'N1': return `h_${sha24(sql + '\0' + oids.join(','))}`;
      case 'N2': return `${this.prefix}_${sha24(sql + '\0' + oids.join(','))}`;
      case 'N3': return `${this.prefix}_${++this.n}`;
      case 'U': throw new Error('scheme U has no names');
    }
  }
}

interface Entry { name: string; bytes: number }
export class StmtCache {
  readonly m = new Map<string, Entry>();
  bytes = 0;
  constructor(readonly maxStmts: number, readonly maxBytes: number) {}
  get(k: string): Entry | undefined { const e = this.m.get(k); if (e) { this.m.delete(k); this.m.set(k, e); } return e; }
  /** Adds an entry and returns the names evicted, oldest first. The newest entry is never evicted. */
  add(k: string, e: Entry): string[] {
    this.m.set(k, e); this.bytes += e.bytes;
    const ev: string[] = [];
    while ((this.m.size > this.maxStmts || this.bytes > this.maxBytes) && this.m.size > 1) {
      const [ok, oe] = this.m.entries().next().value as [string, Entry];
      this.m.delete(ok); this.bytes -= oe.bytes; ev.push(oe.name);
    }
    return ev;
  }
  delete(k: string): void { const e = this.m.get(k); if (e) { this.m.delete(k); this.bytes -= e.bytes; } }
  get size(): number { return this.m.size; }
}

export interface Resp {
  /** Backend message types in order, e.g. "2 T D C Z". */
  types: string;
  errors: { code: string; message: string }[];
  cols: string[] | null;
  formats: number[];
  rawRows: (Uint8Array | null)[][];
  tag: string | null;
  status: string | null; // ReadyForQuery transaction status: I, T or E
  closed: boolean;
  timeout: boolean;
}

const rawRow = (body: Uint8Array): (Uint8Array | null)[] => {
  const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const n = dv.getInt16(0); let o = 2; const out: (Uint8Array | null)[] = [];
  for (let i = 0; i < n; i++) { const len = dv.getInt32(o); o += 4; if (len === -1) out.push(null); else { out.push(body.slice(o, o + len)); o += len; } }
  return out;
};

export function digest(msgs: Timed[], end: 'ok' | 'timeout' | 'closed'): Resp {
  const r: Resp = { types: '', errors: [], cols: null, formats: [], rawRows: [], tag: null, status: null, closed: end === 'closed', timeout: end === 'timeout' };
  const ts: string[] = [];
  for (const m of msgs) {
    if (m.type === 'N' || m.type === 'S') continue;
    ts.push(m.type);
    if (m.type === 'E') { const e = decodeError(m.body); r.errors.push({ code: e.code ?? '', message: e.message ?? '' }); }
    else if (m.type === 'T') { const c = decodeRowDescription(m.body); r.cols = c.map((x) => x.name); r.formats = c.map((x) => x.format); }
    else if (m.type === 'D') r.rawRows.push(rawRow(m.body));
    else if (m.type === 'C') r.tag = readCString(m.body, 0)[0];
    else if (m.type === 'Z') r.status = String.fromCharCode(m.body[0]!);
  }
  r.types = ts.join(' ');
  return r;
}

export const cellText = (c: Uint8Array | null): string | null => (c === null ? null : new TextDecoder().decode(c));

export class StatementUnavailable extends Error {
  constructor(readonly code: string, readonly sqlstateMessage: string) { super(`named statement unavailable (${code}) inside a transaction block: ${sqlstateMessage}`); }
}

export interface ExecResult {
  /** Every response received, in order: the first attempt and, after a fallback, the unnamed re-run. */
  resps: Resp[];
  /** The response the caller acts on. */
  final: Resp;
  firstError: { code: string; message: string } | null;
  fallbackUsed: boolean;
  /** Set instead of a retry when the statement was unavailable inside a transaction block. */
  typed: StatementUnavailable | null;
  /** Client writes that waited for a reply (one per round trip). */
  flushes: number;
  parsed: boolean;
  evicted: number;
  name: string;
}

export class Session {
  readonly cache: StmtCache;
  readonly namer: Namer;
  /** ReadyForQuery transaction status of the last reply: I, T or E. */
  status = 'I';
  dead = false;
  constructor(readonly conn: PgConn, readonly policy: Policy, processCounter: { n: number }) {
    this.cache = new StmtCache(policy.maxStmts, policy.maxBytes);
    this.namer = new Namer(policy.scheme, processCounter);
  }

  private async roundTrip(bytes: Uint8Array, timeoutMs = 10000): Promise<Resp> {
    this.conn.write(bytes);
    const c = await this.conn.collect(1, timeoutMs);
    const r = digest(c.msgs, c.end);
    if (c.end !== 'ok') this.dead = true;
    if (r.status) this.status = r.status;
    return r;
  }

  /** Simple-protocol statement(s), e.g. BEGIN, SET LOCAL ..., COMMIT. */
  simple(sql: string): Promise<Resp> { return this.roundTrip(query(sql)); }

  /** One statement through the named-statement path. The closes of evicted statements are pipelined in front of the same flush. */
  async exec(sql: string, oids: number[], params: (string | null)[], resultFormats: number[] = []): Promise<ExecResult> {
    if (this.policy.scheme === 'U') { const r = await this.execUnnamed(sql, oids, params, resultFormats); return { resps: [r], final: r, firstError: r.errors[0] ?? null, fallbackUsed: false, typed: null, flushes: 1, parsed: false, evicted: 0, name: '' }; }
    const key = sql + '\0' + oids.join(',');
    const wasInTxn = this.status !== 'I';
    let ent = this.cache.get(key); let evictedNames: string[] = []; const needParse = !ent;
    if (!ent) { ent = { name: this.namer.name(sql, oids), bytes: Buffer.byteLength(sql) }; evictedNames = this.cache.add(key, ent); }
    const parts: Uint8Array[] = evictedNames.map((n) => closeMsg('S', n));
    if (needParse) parts.push(parse(ent.name, sql, oids));
    parts.push(bind('', ent.name, params, resultFormats), describe('P', ''), execute('', 0), sync());
    const out: ExecResult = { resps: [], final: null as unknown as Resp, firstError: null, fallbackUsed: false, typed: null, flushes: 1, parsed: needParse, evicted: evictedNames.length, name: ent.name };
    const r1 = await this.roundTrip(u8(...parts));
    out.resps.push(r1); out.final = r1;
    const err = r1.errors[0];
    if (!err) return out;
    out.firstError = err;
    if (err.code === '26000') this.cache.delete(key); // the statement is not on this backend: parse it again on the next use
    // 42P05: the name exists on this backend. Under N2 and N3 only this connection can have created it, so the entry stays.
    if (this.policy.fallback && (err.code === '26000' || err.code === '42P05')) {
      if (wasInTxn) { out.typed = new StatementUnavailable(err.code, err.message); return out; }
      const r2 = await this.roundTrip(u8(parse('', sql, oids), bind('', '', params, resultFormats), describe('P', ''), execute('', 0), sync()));
      out.resps.push(r2); out.final = r2; out.fallbackUsed = true; out.flushes = 2;
    }
    return out;
  }

  /** The unnamed one-flush form (ADR 051 default). */
  async execUnnamed(sql: string, oids: number[], params: (string | null)[], resultFormats: number[] = []): Promise<Resp> {
    return this.roundTrip(u8(parse('', sql, oids), bind('', '', params, resultFormats), describe('P', ''), execute('', 0), sync()));
  }

  close(): void { this.conn.close(); this.dead = true; }
}
