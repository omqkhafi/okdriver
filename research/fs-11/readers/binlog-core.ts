// Research code, not production-ready. The event loop shared by the MySQL and MariaDB binlog readers; everything that differs
// between the two (GTID events, the dump command, start state, position text) is a method of the subclass.
import { connect, type Connection } from '../lib/mywire/connect.ts';
import { ConnectionClosedError } from '../lib/mywire/shared/errors.ts';
import { parseErr } from '../lib/mywire/shared/result.ts';
import type { CommonEvent, Position, Reader, ReaderOptions, RowEvent, RunEnd, Sink } from '../lib/types.ts';
import { Delivery } from './common.ts';
import { EV, parseHeader, parseQuery, parseRows, parseTableMap, type EventHeader, type TableMap } from './binlog-rows.ts';

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export const crc32 = (b: Uint8Array): number => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export interface TxnStart { id: string; time: number; ext: Record<string, unknown>; standalone?: boolean }

export abstract class BinlogReader implements Reader {
  abstract readonly engine: 'mysql' | 'mariadb';
  protected conn: Connection | null = null;
  protected stopped = false;
  protected file = '';
  protected firstFile: string | null = null;
  protected out!: Delivery;
  protected crc = false;
  crcChecked = false;
  protected tms = new Map<number, TableMap>();
  counts: Record<string, number> = {};
  constructor(protected o: ReaderOptions) {}

  // ---- engine-specific
  protected abstract setup(conn: Connection, from: Position): Promise<void>;
  protected abstract dumpPayload(from: Position): Buffer;
  protected abstract onGtid(b: Buffer, h: EventHeader): TxnStart | null;
  /** The position that means "resume after this transaction". `gtidDone` is called when the transaction was delivered. */
  protected abstract resumeAfter(start: TxnStart, endPos: number): Position;
  protected abstract gtidDone(start: TxnStart): void;
  protected abstract position(file: string, offset: number): Position;
  /** MariaDB: a GTID flagged standalone is a DDL; MySQL: decided by the Query event. */
  protected abstract commitTimeOf(start: TxnStart, h: EventHeader): number;

  ack(_pos: Position): void { /* the binlog dump has no server-side acknowledgement */ }
  stop(): void { this.stopped = true; this.conn?.destroy(); }

  async run(from: Position | null, sink: Sink): Promise<RunEnd> {
    if (!from) throw new Error('the binlog readers need an explicit start position');
    this.out ??= new Delivery(sink, this.o.fault);
    (this.out as any).sink = sink;
    this.stopped = false; this.tms.clear();
    let conn: Connection;
    try { conn = await connect({ host: this.o.host, port: this.o.port, user: 'root', password: '', database: 'fs11', connectTimeoutMs: 8000 }); }
    catch (e: any) { return { how: 'error', error: 'connect: ' + String(e.message ?? e) }; }
    this.conn = conn;
    this.out.newConnection();
    try {
      await conn.query(`SET @master_heartbeat_period=${(this.o.heartbeatMs ?? 500) * 1_000_000}`);
      await conn.query(`SET @source_heartbeat_period=${(this.o.heartbeatMs ?? 500) * 1_000_000}`);
      // the source refuses a reader that does not say it can handle the checksum the source logs (error 1236)
      const cs = String((await conn.rows('SELECT @@global.binlog_checksum'))[0]?.[0] ?? 'NONE');
      await conn.query(`SET @master_binlog_checksum='${cs}'`);
      await conn.query(`SET @source_binlog_checksum='${cs}'`);
      this.crc = cs === 'CRC32';
      await this.setup(conn, from);
      await conn.writeRaw(this.dumpPayload(from), 0);
      conn.beginRawResponse();
      let txn: { start: TxnStart; events: CommonEvent[]; inBody: boolean } | null = null;
      for (;;) {
        const p = await conn.readPacket();
        const h0 = p.payload[0];
        if (h0 === 0xff) { const e = parseErr(p.payload); return { how: 'error', error: `[${e.errno}] ${e.message}` }; }
        if (h0 === 0xfe) return { how: 'closed', error: 'EOF packet' };
        if (h0 !== 0x00) throw new Error('unexpected packet header ' + h0);
        let b = p.payload.subarray(1);
        const h = parseHeader(b);
        this.counts[String(h.type)] = (this.counts[String(h.type)] ?? 0) + 1;
        if (h.type === EV.FORMAT_DESCRIPTION) { this.crcChecked = this.crc && crc32(b.subarray(0, b.length - 4)) === b.readUInt32LE(b.length - 4); continue; }
        if (this.crc) b = b.subarray(0, b.length - 4);
        const end = b.length;
        switch (h.type) {
          case EV.ROTATE: { const name = b.subarray(19 + 8, end).toString('utf8'); this.file = name; this.firstFile ??= name; break; }
          case EV.HEARTBEAT: case EV.HEARTBEAT_V2: {
            const name = h.type === EV.HEARTBEAT ? b.subarray(19, end).toString('utf8') : this.file;
            this.out.put([{ kind: 'heartbeat', pos: this.position(name || this.file, h.logPos), ext: { logFile: name } }]);
            break;
          }
          case EV.GTID: case EV.ANON_GTID: case EV.MARIA_GTID: {
            const s = this.onGtid(b, h); if (!s) break;
            txn = { start: s, events: [], inBody: false };
            const ev: CommonEvent = { kind: 'begin', pos: this.position(this.file, h.logPos), txn: { id: s.id }, ext: s.ext };
            if (this.out.earlyDeliver) this.out.put([ev]); else txn.events.push(ev);
            break;
          }
          case EV.QUERY: {
            if (!txn) break;
            const q = parseQuery(b, end);
            if (q.sql === 'BEGIN') { txn.inBody = true; break; }
            if (q.sql === 'COMMIT') { this.commit(txn, h, h.logPos); txn = null; break; }
            // a statement that is not BEGIN or COMMIT between GTID and the next GTID is a DDL transaction of its own
            const rel: CommonEvent = { kind: 'relation', pos: this.position(this.file, h.logPos), ext: { ddl: q.sql, ddlDb: q.db, threadId: q.threadId } };
            if (this.out.earlyDeliver) this.out.put([rel]); else txn.events.push(rel);
            this.commit(txn, h, h.logPos); txn = null; break;
          }
          case EV.TABLE_MAP: { const tm = parseTableMap(b, 19, end); this.tms.set(tm.id, tm); break; }
          case EV.WRITE_V1: case EV.UPDATE_V1: case EV.DELETE_V1: case EV.WRITE_V2: case EV.UPDATE_V2: case EV.DELETE_V2: {
            if (!txn) throw new Error('row event outside a transaction');
            const r = parseRows(b, h.type, this.tms, end); const tm = this.tms.get(r.tableId)!;
            for (const row of r.rows) {
              const ev: RowEvent = { kind: r.kind, pos: this.position(this.file, h.logPos), table: { schema: tm.schema, name: tm.table }, ...(row.before ? { before: row.before } : {}), ...(row.after ? { after: row.after } : {}), ...(tm.names ? { columns: tm.names } : {}), ext: { tableId: r.tableId, typeCodes: tm.types, typeMeta: tm.meta } };
              if (this.out.earlyDeliver) this.out.put([ev]); else txn.events.push(ev);
            }
            break;
          }
          case EV.XID: { if (!txn) throw new Error('XID outside a transaction'); this.commit(txn, h, h.logPos, b.readBigUInt64LE(19)); txn = null; break; }
          default: break; // Previous_gtids, Gtid_list, checkpoints, annotate, rows-query, stop: counted
        }
      }
    } catch (e: any) {
      if (this.stopped) return { how: 'stopped' };
      if (e instanceof ConnectionClosedError || /closed|reset|EPIPE/i.test(String(e.message))) return { how: 'closed', error: String(e.message) };
      return { how: 'error', error: String(e.stack ?? e.message ?? e).split('\n').slice(0, 3).join(' | ') };
    } finally { conn.destroy(); }
  }

  private commit(txn: { start: TxnStart; events: CommonEvent[] }, h: EventHeader, endPos: number, xid?: bigint): void {
    const resume = this.resumeAfter(txn.start, endPos);
    const ev: CommonEvent = { kind: 'commit', pos: this.position(this.file, endPos), txn: { id: txn.start.id }, time: this.commitTimeOf(txn.start, h), resume, ext: xid !== undefined ? { xid: Number(xid) } : {} };
    if (this.out.earlyDeliver) this.out.put([ev]); else { txn.events.push(ev); this.out.put(txn.events); }
    this.gtidDone(txn.start);
  }
}
