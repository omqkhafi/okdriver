// Research reader: MariaDB binlog over COM_BINLOG_DUMP with @slave_connect_state (MariaDB's own GTID), row-based. Minimal, not production-ready.
import type { Connection } from '../lib/mywire/connect.ts';
import type { MariaPosition, Position } from '../lib/types.ts';
import { BinlogReader, type TxnStart } from './binlog-core.ts';
import type { EventHeader } from './binlog-rows.ts';
import { faultFile } from './common.ts';

export class MariaDbReader extends BinlogReader {
  readonly engine = 'mariadb' as const;
  /** domain -> 'domain-server-seq' of the last delivered transaction of that domain */
  private state = new Map<number, string>();

  protected async setup(conn: Connection, from: Position): Promise<void> {
    if (from.engine !== 'mariadb') throw new Error('wrong position type');
    await conn.query('SET @mariadb_slave_capability=4');
    this.state.clear();
    if (from.gtid !== undefined) {
      for (const g of from.gtid.split(',').filter(Boolean)) this.state.set(Number(g.split('-')[0]), g);
      await conn.query(`SET @slave_connect_state='${from.gtid}'`);
    }
  }

  protected dumpPayload(from: Position): Buffer {
    const f = from as MariaPosition;
    const h = Buffer.alloc(11); h.writeUInt8(0x12, 0);
    h.writeUInt32LE(f.gtid !== undefined ? 4 : f.offset, 1); h.writeUInt16LE(0, 5); h.writeUInt32LE(this.o.serverId ?? 7000, 7);
    return Buffer.concat([h, Buffer.from(f.gtid !== undefined ? '' : f.file)]);
  }

  protected onGtid(b: Buffer, h: EventHeader): TxnStart | null {
    if (h.type !== 162) return null;
    const seq = Number(b.readBigUInt64LE(19)); const domain = b.readUInt32LE(27); const flags = b[31]!;
    const ext: Record<string, unknown> = { domain, serverId: h.serverId, seq, gtidFlags: flags, standalone: (flags & 1) !== 0, ddl: (flags & 32) !== 0 };
    if (flags & 2) ext['commitId'] = Number(b.readBigUInt64LE(32));
    return { id: `${domain}-${h.serverId}-${seq}`, time: h.ts, ext, standalone: (flags & 1) !== 0 };
  }

  /** MariaDB has no commit timestamp in the GTID event: the header time of the event that closes the transaction. */
  protected commitTimeOf(_start: TxnStart, h: EventHeader): number { return h.ts; }

  protected position(file: string, offset: number): MariaPosition { return { engine: 'mariadb', file, offset }; }

  protected resumeAfter(start: TxnStart, endPos: number): MariaPosition {
    if (this.o.fault === 'plain-offset') return { engine: 'mariadb', file: faultFile(this.firstFile, this.file), offset: endPos };
    const next = new Map(this.state); next.set(start.ext['domain'] as number, start.id);
    return { engine: 'mariadb', file: this.file, offset: endPos, gtid: [...next.values()].join(',') };
  }
  protected gtidDone(start: TxnStart): void { this.state.set(start.ext['domain'] as number, start.id); }
}
