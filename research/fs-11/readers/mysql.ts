// Research reader: MySQL binlog over COM_BINLOG_DUMP_GTID (GTID auto-position), row-based. Minimal, not production-ready.
import type { Connection } from '../lib/mywire/connect.ts';
import type { MySqlPosition, Position } from '../lib/types.ts';
import { BinlogReader, type TxnStart } from './binlog-core.ts';
import type { EventHeader } from './binlog-rows.ts';
import { faultFile } from './common.ts';

/** Executed GTID set: uuid -> inclusive intervals, text form `uuid:1-6:8`. */
export class GtidSet {
  private m = new Map<string, [number, number][]>();
  static parse(s: string): GtidSet {
    const g = new GtidSet();
    for (const part of s.split(',').map((x) => x.trim().replace(/\n/g, '')).filter(Boolean)) {
      const [uuid, ...ivs] = part.split(':') as [string, ...string[]];
      g.m.set(uuid.toLowerCase(), ivs.map((iv) => { const [a, b] = iv.split('-'); return [Number(a), Number(b ?? a)] as [number, number]; }));
    }
    return g;
  }
  add(uuid: string, n: number): void {
    const ivs = this.m.get(uuid) ?? []; this.m.set(uuid, ivs);
    ivs.push([n, n]); ivs.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const iv of ivs) { const last = merged.at(-1); if (last && iv[0] <= last[1] + 1) last[1] = Math.max(last[1], iv[1]); else merged.push([...iv]); }
    this.m.set(uuid, merged);
  }
  toString(): string { return [...this.m].map(([u, ivs]) => `${u}:${ivs.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(':')}`).join(','); }
  /** COM_BINLOG_DUMP_GTID encoding: n_sids, then per sid: 16 bytes, n_intervals, [start, end exclusive]. */
  encode(): Buffer {
    const parts: Buffer[] = []; const n = Buffer.alloc(8); n.writeBigUInt64LE(BigInt(this.m.size)); parts.push(n);
    for (const [u, ivs] of this.m) {
      parts.push(Buffer.from(u.replace(/-/g, ''), 'hex'));
      const c = Buffer.alloc(8); c.writeBigUInt64LE(BigInt(ivs.length)); parts.push(c);
      for (const [a, b] of ivs) { const x = Buffer.alloc(16); x.writeBigUInt64LE(BigInt(a)); x.writeBigUInt64LE(BigInt(b + 1), 8); parts.push(x); }
    }
    return Buffer.concat(parts);
  }
  clone(): GtidSet { return GtidSet.parse(this.toString()); }
}

export class MySqlReader extends BinlogReader {
  readonly engine = 'mysql' as const;
  private exec = new GtidSet();

  protected async setup(_conn: Connection, from: Position): Promise<void> {
    if (from.engine !== 'mysql') throw new Error('wrong position type');
    if (from.gtidSet !== undefined) this.exec = GtidSet.parse(from.gtidSet);
  }

  protected dumpPayload(from: Position): Buffer {
    const f = from as MySqlPosition;
    const serverId = this.o.serverId ?? 7000;
    if (f.gtidSet !== undefined) {
      const data = this.exec.encode();
      const head = Buffer.alloc(1 + 2 + 4 + 4 + 8);
      head.writeUInt8(0x1e, 0); head.writeUInt16LE(0x04 /* BINLOG_THROUGH_GTID */, 1); head.writeUInt32LE(serverId, 3); head.writeUInt32LE(0, 7); head.writeBigUInt64LE(4n, 11);
      const sz = Buffer.alloc(4); sz.writeUInt32LE(data.length);
      return Buffer.concat([head, sz, data]);
    }
    // file and offset: COM_BINLOG_DUMP (used only by the plain-offset fault, which keeps nothing but a number)
    const name = Buffer.from(f.file);
    const h = Buffer.alloc(11); h.writeUInt8(0x12, 0); h.writeUInt32LE(f.offset, 1); h.writeUInt16LE(0, 5); h.writeUInt32LE(serverId, 7);
    return Buffer.concat([h, name]);
  }

  protected onGtid(b: Buffer, h: EventHeader): TxnStart | null {
    if (h.type !== 33) return null; // anonymous GTIDs are not in this workload
    let o = 19;
    const flags = b[o]!; o += 1;
    const sid = b.subarray(o, o + 16).toString('hex'); o += 16;
    const uuid = `${sid.slice(0, 8)}-${sid.slice(8, 12)}-${sid.slice(12, 16)}-${sid.slice(16, 20)}-${sid.slice(20)}`;
    const gno = Number(b.readBigUInt64LE(o)); o += 8;
    let lastCommitted = 0, seq = 0;
    if (b[o] === 2) { o += 1; lastCommitted = Number(b.readBigUInt64LE(o)); seq = Number(b.readBigUInt64LE(o + 8)); o += 16; }
    const ts7 = () => { const lo = b.readUInt32LE(o); let hi = b.readUIntLE(o + 4, 3); const has = (hi & 0x800000) !== 0; hi &= 0x7fffff; o += 7; return { us: hi * 2 ** 32 + lo, has }; };
    const imm = ts7(); const orig = imm.has ? ts7() : { us: imm.us, has: false };
    // transaction_length: a packed integer
    let txLen = 0; const f0 = b[o]!; o += 1;
    if (f0 < 251) txLen = f0; else if (f0 === 252) { txLen = b.readUInt16LE(o); o += 2; } else if (f0 === 253) { txLen = b.readUIntLE(o, 3); o += 3; } else if (f0 === 254) { txLen = Number(b.readBigUInt64LE(o)); o += 8; }
    const ext: Record<string, unknown> = { headerTime: h.ts, transactionLength: txLen, serverUuid: uuid, gno, flags, lastCommitted, sequenceNumber: seq, immediateCommitTsUs: imm.us, originalCommitTsUs: orig.us, serverId: h.serverId };
    return { id: `${uuid}:${gno}`, time: Math.floor(orig.us / 1e6), ext };
  }

  protected commitTimeOf(start: TxnStart): number { return start.time; }

  protected position(file: string, offset: number): MySqlPosition { return { engine: 'mysql', file, offset }; }

  protected resumeAfter(start: TxnStart, endPos: number): MySqlPosition {
    if (this.o.fault === 'plain-offset') return { engine: 'mysql', file: faultFile(this.firstFile, this.file), offset: endPos }; // one number, no file, no GTID set
    const next = this.exec.clone(); next.add(start.ext['serverUuid'] as string, start.ext['gno'] as number);
    return { engine: 'mysql', file: this.file, offset: endPos, gtidSet: next.toString() };
  }
  protected gtidDone(start: TxnStart): void { this.exec.add(start.ext['serverUuid'] as string, start.ext['gno'] as number); }
}
