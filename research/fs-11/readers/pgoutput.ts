// Research reader: PostgreSQL logical replication, pgoutput protocol version 1, no streaming of in-progress transactions.
// Minimal and not production-ready. Never exported from src/.
import { PgConn, ConnClosed } from '../lib/pg/client.ts';
import { query, typed, u8, decodeError, readCString } from '../lib/pg/wire.ts';
import type { CommonEvent, Position, Reader, ReaderOptions, RunEnd, Sink, Value, PgPosition, RowEvent } from '../lib/types.ts';
import { T, bigToLsn, lsnToBig } from '../lib/types.ts';
import { Delivery } from './common.ts';

const dec = new TextDecoder();
const PG_EPOCH_S = 946684800; // 2000-01-01 in unix seconds
interface Col { name: string; oid: number; typmod: number; key: boolean }
interface Rel { id: number; ns: string; name: string; ident: string; cols: Col[]; sig: string }

/** The protocol sends type OIDs only; the names are this reader's small table (the oracle prints names from the catalogue). */
const TYPE_NAMES: Record<number, string> = { 20: 'bigint', 21: 'smallint', 23: 'integer', 25: 'text', 1043: 'character varying', 1700: 'numeric', 1114: 'timestamp without time zone', 17: 'bytea' };
const classOf = (oid: number): 'int' | 'dec' | 'text' | 'time' | 'bytes' =>
  oid === 20 || oid === 21 || oid === 23 || oid === 26 ? 'int' : oid === 1700 ? 'dec' : oid === 1114 || oid === 1184 ? 'time' : oid === 17 ? 'bytes' : 'text';

export class PgOutputReader implements Reader {
  readonly engine = 'postgres' as const;
  private conn: PgConn | null = null;
  private stopped = false;
  private lastAck: bigint = 0n;
  private delivered = new Map<string, string>(); // table -> relation signature already handed to the consumer
  private out!: Delivery;
  slotActiveRetries = 0;
  counts: Record<string, number> = {};
  constructor(private o: ReaderOptions) {}

  ack(pos: Position): void {
    if (pos.engine !== 'postgres') throw new Error('wrong position type');
    this.lastAck = lsnToBig(pos.lsn);
    this.sendStatus(false);
  }
  stop(): void { this.stopped = true; this.conn?.destroy(); }

  private clockUs(): bigint { return BigInt(Date.now() - PG_EPOCH_S * 1000) * 1000n; }
  private sendStatus(reply: boolean): void {
    const c = this.conn; if (!c || c.ended) return;
    const b = Buffer.alloc(34); b.write('r', 0);
    b.writeBigUInt64BE(this.lastAck, 1); b.writeBigUInt64BE(this.lastAck, 9); b.writeBigUInt64BE(this.lastAck, 17);
    b.writeBigInt64BE(this.clockUs(), 25); b.writeUInt8(reply ? 1 : 0, 33);
    try { c.write(typed('d', new Uint8Array(b))); } catch { /* connection gone */ }
  }

  async run(from: Position | null, sink: Sink): Promise<RunEnd> {
    this.out ??= new Delivery(sink, this.o.fault);
    // a new Delivery per run would reset fault state; keep one and only swap the sink target
    (this.out as any).sink = sink;
    this.stopped = false;
    if (from && from.engine !== 'postgres') throw new Error('wrong position type');
    const start = (from as PgPosition | null)?.lsn ?? '0/0';
    this.lastAck = lsnToBig(start);
    let conn: PgConn | null = null;
    for (let attempt = 0; attempt < 400 && !this.stopped; attempt++) {
      try {
        conn = await PgConn.connect({ host: this.o.host, port: this.o.port, user: 'postgres', password: '', database: 'fs11', params: { replication: 'database' }, appName: 'fs11-reader' });
      } catch (e: any) { return { how: 'error', error: 'connect: ' + String(e.message ?? e), retriesSlotActive: this.slotActiveRetries }; }
      this.conn = conn;
      conn.write(query(`START_REPLICATION SLOT "${this.o.slot}" LOGICAL ${start} (proto_version '1', publication_names '${this.o.publication ?? 'fs11pub'}')`));
      let first;
      try { first = await conn.read(10000); } catch (e: any) { conn.destroy(); return { how: 'closed', error: String(e.message ?? e), retriesSlotActive: this.slotActiveRetries }; }
      if (first.type === 'E') {
        const err = decodeError(first.body);
        conn.destroy();
        if (err.code === '55006') { this.slotActiveRetries++; await new Promise((r) => setTimeout(r, 5 + Math.min(attempt, 20) * 2)); continue; } // slot still held by the walsender of the cut connection
        return { how: 'error', error: `${err.code} ${err.message}`, retriesSlotActive: this.slotActiveRetries };
      }
      if (first.type !== 'W') { conn.destroy(); return { how: 'error', error: 'expected CopyBothResponse, got ' + first.type }; }
      break;
    }
    if (!conn || this.stopped) return { how: 'stopped', retriesSlotActive: this.slotActiveRetries };
    this.out.newConnection();
    const rels = new Map<number, Rel>();
    let txn: { events: CommonEvent[]; id: string; finalLsn: bigint; commitUs: bigint; pendingSig: Map<string, string> } | null = null;
    try {
      for (;;) {
        const m = await conn.read(30000);
        if (m.type === 'E') return { how: 'error', error: decodeError(m.body).message, retriesSlotActive: this.slotActiveRetries };
        if (m.type === 'c') return { how: 'closed', retriesSlotActive: this.slotActiveRetries };
        if (m.type !== 'd') continue;
        const b = m.body; const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
        const tag = String.fromCharCode(b[0]!);
        if (tag === 'k') {
          const walEnd = dv.getBigUint64(1); const replyRequested = b[17] === 1;
          this.counts['k'] = (this.counts['k'] ?? 0) + 1;
          this.out.put([{ kind: 'heartbeat', pos: { engine: 'postgres', lsn: bigToLsn(walEnd) }, ext: { clockUs: Number(dv.getBigInt64(9)), replyRequested } }]);
          if (replyRequested) this.sendStatus(false);
          continue;
        }
        if (tag !== 'w') continue;
        const dataStart = dv.getBigUint64(1);
        const p = 25; const t = String.fromCharCode(b[p]!);
        this.counts[t] = (this.counts[t] ?? 0) + 1;
        const pos: PgPosition = { engine: 'postgres', lsn: bigToLsn(dataStart) };
        if (t === 'B') {
          const finalLsn = dv.getBigUint64(p + 1); const commitUs = dv.getBigInt64(p + 9); const xid = dv.getUint32(p + 17);
          txn = { events: [], id: String(xid), finalLsn, commitUs, pendingSig: new Map() };
          const ev: CommonEvent = { kind: 'begin', pos, txn: { id: String(xid) }, ext: { xid, finalLsn: bigToLsn(finalLsn), commitTimeUs: Number(commitUs) } };
          if (this.out.earlyDeliver) this.out.put([ev]); else txn.events.push(ev);
        } else if (t === 'R') {
          let o = p + 1; const id = dv.getUint32(o); o += 4;
          let s: string; [s, o] = readCString(b, o); const ns = s;
          [s, o] = readCString(b, o); const name = s;
          const ident = String.fromCharCode(b[o]!); o += 1;
          const n = dv.getInt16(o); o += 2;
          const cols: Col[] = [];
          for (let i = 0; i < n; i++) {
            const flags = b[o]!; o += 1;
            [s, o] = readCString(b, o);
            const oid = dv.getUint32(o); const typmod = dv.getInt32(o + 4); o += 8;
            cols.push({ name: s, oid, typmod, key: (flags & 1) === 1 });
          }
          const sig = cols.map((c) => `${c.name}:${c.oid}:${c.typmod}`).join(',') + '|' + ident;
          rels.set(id, { id, ns, name, ident, cols, sig });
          const key = `${ns}.${name}`;
          if (txn && this.delivered.get(key) !== sig && !txn.pendingSig.has(key)) {
            txn.pendingSig.set(key, sig);
            const ev: CommonEvent = { kind: 'relation', pos, table: { schema: ns, name }, columns: cols.map((c) => c.name), ext: { relid: id, replicaIdentity: ident, keyFlags: cols.map((c) => c.key), typeOids: cols.map((c) => c.oid), typeName: cols.map((c) => TYPE_NAMES[c.oid] ?? `oid:${c.oid}`), typmods: cols.map((c) => c.typmod) } };
            if (this.out.earlyDeliver) this.out.put([ev]); else txn.events.push(ev);
          }
        } else if (t === 'I' || t === 'U' || t === 'D') {
          if (!txn) throw new Error('row message outside a transaction');
          const rel = rels.get(dv.getUint32(p + 1));
          if (!rel) throw new Error('row message for an unknown relation');
          let o = p + 5;
          let before: Value[] | undefined; let after: Value[] | undefined; let oldKind: string | null = null;
          if (t === 'U' && (b[o] === 0x4b || b[o] === 0x4f)) { oldKind = String.fromCharCode(b[o]!); [before, o] = this.tuple(b, o + 1, rel, oldKind === 'K'); }
          if (t === 'D') { oldKind = String.fromCharCode(b[o]!); [before, o] = this.tuple(b, o + 1, rel, oldKind === 'K'); }
          else { o += 1; [after, o] = this.tuple(b, o, rel); }
          const ev: RowEvent = { kind: t === 'I' ? 'insert' : t === 'U' ? 'update' : 'delete', pos, table: { schema: rel.ns, name: rel.name }, ...(before ? { before } : {}), ...(after ? { after } : {}), columns: rel.cols.map((c) => c.name), ext: { relid: rel.id, oldTupleKind: oldKind, typeNames: undefined } };
          if (this.out.earlyDeliver) this.out.put([ev]); else txn.events.push(ev);
        } else if (t === 'C') {
          if (!txn) throw new Error('commit outside a transaction');
          const flags = b[p + 1]!; const commitLsn = dv.getBigUint64(p + 2); const endLsn = dv.getBigUint64(p + 10); const commitUs = dv.getBigInt64(p + 18);
          const resumeLsn = this.o.fault === 'plain-offset' ? commitLsn : endLsn;
          const ev: CommonEvent = { kind: 'commit', pos: { engine: 'postgres', lsn: bigToLsn(endLsn) }, txn: { id: txn.id }, time: Math.floor(Number(commitUs) / 1e6) + PG_EPOCH_S, resume: { engine: 'postgres', lsn: bigToLsn(resumeLsn) }, ext: { flags, commitLsn: bigToLsn(commitLsn), endLsn: bigToLsn(endLsn), commitTimeUs: Number(commitUs) + PG_EPOCH_S * 1e6 } };
          if (this.out.earlyDeliver) this.out.put([ev]); else { txn.events.push(ev); this.out.put(txn.events); }
          for (const [k, v] of txn.pendingSig) this.delivered.set(k, v); // committed with the delivery, not with the receipt
          txn = null;
        }
        // T (truncate), Y (type), O (origin), M (message) are counted and not decoded
      }
    } catch (e: any) {
      if (this.stopped) return { how: 'stopped', retriesSlotActive: this.slotActiveRetries };
      if (e instanceof ConnClosed) return { how: 'closed', error: e.message, retriesSlotActive: this.slotActiveRetries };
      return { how: 'error', error: String(e.message ?? e), retriesSlotActive: this.slotActiveRetries };
    } finally { conn.destroy(); }
  }

  private tuple(b: Uint8Array, o: number, rel: Rel, keyOnly = false): [Value[], number] {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const n = dv.getInt16(o); o += 2;
    const out: Value[] = [];
    for (let i = 0; i < n; i++) {
      const k = String.fromCharCode(b[o]!); o += 1;
      if (k === 'n') out.push(keyOnly && !rel.cols[i]!.key ? T.absent : T.null); // a key-only old tuple sends the non-key columns as null
      else if (k === 'u') out.push(T.unchanged);
      else if (k === 't') {
        const len = dv.getInt32(o); o += 4;
        const s = dec.decode(b.subarray(o, o + len)); o += len;
        const cls = classOf(rel.cols[i]!.oid);
        out.push(cls === 'bytes' ? T.of('bytes', s.replace(/^\\x/, '').toLowerCase()) : T.of(cls, s));
      } else throw new Error('unexpected tuple column kind ' + k);
    }
    return [out, o];
  }
}
void u8;
