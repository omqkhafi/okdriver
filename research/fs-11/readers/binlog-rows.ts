// Research code: binlog event header, TABLE_MAP and row events, as far as the workload needs. Shared by the MySQL and MariaDB
// readers (the layout of these events is identical on both for the types used here). Not production-ready.
import type { Value } from '../lib/types.ts';
import { T } from '../lib/types.ts';

export interface EventHeader { ts: number; type: number; serverId: number; size: number; logPos: number; flags: number }
export const parseHeader = (b: Buffer): EventHeader => ({ ts: b.readUInt32LE(0), type: b[4]!, serverId: b.readUInt32LE(5), size: b.readUInt32LE(9), logPos: b.readUInt32LE(13), flags: b.readUInt16LE(17) });

export const EV = { QUERY: 2, STOP: 3, ROTATE: 4, FORMAT_DESCRIPTION: 15, XID: 16, TABLE_MAP: 19, WRITE_V1: 23, UPDATE_V1: 24, DELETE_V1: 25, HEARTBEAT: 27, WRITE_V2: 30, UPDATE_V2: 31, DELETE_V2: 32, GTID: 33, ANON_GTID: 34, PREVIOUS_GTIDS: 35, HEARTBEAT_V2: 41, MARIA_ANNOTATE: 160, MARIA_CHECKPOINT: 161, MARIA_GTID: 162, MARIA_GTID_LIST: 163 } as const;

export class Cursor {
  constructor(public b: Buffer, public o = 0) {}
  u8() { return this.b[this.o++]!; }
  u16() { const v = this.b.readUInt16LE(this.o); this.o += 2; return v; }
  u32() { const v = this.b.readUInt32LE(this.o); this.o += 4; return v; }
  u48() { const v = this.b.readUIntLE(this.o, 6); this.o += 6; return v; }
  u64() { const v = this.b.readBigUInt64LE(this.o); this.o += 8; return v; }
  lenenc(): number { const f = this.u8(); if (f < 251) return f; if (f === 252) return this.u16(); if (f === 253) { const v = this.b.readUIntLE(this.o, 3); this.o += 3; return v; } const v = Number(this.u64()); return v; }
  bytes(n: number) { const v = this.b.subarray(this.o, this.o + n); this.o += n; return v; }
}

export interface TableMap {
  id: number; schema: string; table: string; types: number[]; meta: number[]; nullable: boolean[];
  names?: string[]; metaTlv: number[];
}

const META_LEN: Record<number, number> = { 15: 2, 253: 2, 254: 2, 246: 2, 252: 1, 245: 1, 255: 1, 18: 1, 17: 1, 19: 1, 4: 1, 5: 1, 16: 2, 247: 2, 248: 2 };

export function parseTableMap(b: Buffer, off: number, end: number): TableMap {
  const c = new Cursor(b, off);
  const id = c.u48(); c.u16();
  const sl = c.u8(); const schema = c.bytes(sl).toString('utf8'); c.u8();
  const tl = c.u8(); const table = c.bytes(tl).toString('utf8'); c.u8();
  const n = c.lenenc();
  const types = [...c.bytes(n)];
  const metaLen = c.lenenc(); const metaBuf = c.bytes(metaLen);
  const meta: number[] = []; let mo = 0;
  for (const t of types) {
    const len = META_LEN[t] ?? 0;
    if (len === 0) meta.push(0);
    else if (len === 1) meta.push(metaBuf[mo]!);
    else meta.push(t === 246 ? (metaBuf[mo]! << 8) | metaBuf[mo + 1]! : t === 15 || t === 253 || t === 254 || t === 16 ? metaBuf.readUInt16LE(mo) : metaBuf.readUInt16LE(mo));
    mo += len;
  }
  const nb = c.bytes((n + 7) >> 3);
  const nullable = types.map((_, i) => ((nb[i >> 3]! >> (i & 7)) & 1) === 1);
  const tm: TableMap = { id, schema, table, types, meta, nullable, metaTlv: [] };
  // optional metadata (binlog_row_metadata=FULL): type byte, lenenc length, value
  while (c.o < end) {
    const t = c.u8(); const len = c.lenenc(); const v = c.bytes(len);
    tm.metaTlv.push(t);
    if (t === 4) { const names: string[] = []; const k = new Cursor(Buffer.from(v)); while (k.o < v.length) { const l = k.lenenc(); names.push(k.bytes(l).toString('utf8')); } tm.names = names; }
  }
  return tm;
}

const DIG = [0, 1, 1, 2, 2, 3, 3, 4, 4, 4];
function decimal(b: Buffer, o: number, precision: number, scale: number): [string, number] {
  const intg = precision - scale; const i0 = Math.floor(intg / 9), i0x = intg % 9, f0 = Math.floor(scale / 9), f0x = scale % 9;
  const size = i0 * 4 + DIG[i0x]! + f0 * 4 + DIG[f0x]!;
  const buf = Buffer.from(b.subarray(o, o + size));
  const neg = (buf[0]! & 0x80) === 0;
  buf[0] = buf[0]! ^ 0x80;
  if (neg) for (let i = 0; i < buf.length; i++) buf[i] = ~buf[i]! & 0xff;
  let p = 0;
  const rd = (n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + buf[p++]!; return v; };
  let ip = '';
  if (i0x) ip += String(rd(DIG[i0x]!));
  for (let i = 0; i < i0; i++) ip += String(rd(4)).padStart(9, '0');
  ip = ip.replace(/^0+(?=\d)/, '') || '0';
  let fp = '';
  for (let i = 0; i < f0; i++) fp += String(rd(4)).padStart(9, '0');
  if (f0x) fp += String(rd(DIG[f0x]!)).padStart(f0x, '0');
  return [(neg && /[1-9]/.test(ip + fp) ? '-' : '') + ip + (scale > 0 ? '.' + fp : ''), o + size];
}

function datetime2(b: Buffer, o: number, fsp: number): [string, number] {
  const v = BigInt('0x' + b.subarray(o, o + 5).toString('hex')) - 0x8000000000n;
  const ym = Number((v >> 22n) & 0x1ffffn);
  const p2 = (n: bigint | number) => String(n).padStart(2, '0');
  const s = `${String(Math.floor(ym / 13)).padStart(4, '0')}-${p2(ym % 13)}-${p2((v >> 17n) & 0x1fn)} ${p2((v >> 12n) & 0x1fn)}:${p2((v >> 6n) & 0x3fn)}:${p2(v & 0x3fn)}`;
  return [s, o + 5 + ((fsp + 1) >> 1)];
}

export class Unsupported extends Error {}

function decodeValue(b: Buffer, o: number, type: number, meta: number): [Value, number] {
  switch (type) {
    case 1: return [T.of('int', String(b.readInt8(o))), o + 1];
    case 2: return [T.of('int', String(b.readInt16LE(o))), o + 2];
    case 9: return [T.of('int', String(b.readIntLE(o, 3))), o + 3];
    case 3: return [T.of('int', String(b.readInt32LE(o))), o + 4];
    case 8: return [T.of('int', String(b.readBigInt64LE(o))), o + 8];
    case 246: { const [s, n] = decimal(b, o, meta >> 8, meta & 0xff); return [T.of('dec', s), n]; }
    case 15: case 253: { const two = meta > 255; const len = two ? b.readUInt16LE(o) : b[o]!; o += two ? 2 : 1; return [T.of('text', b.subarray(o, o + len).toString('utf8')), o + len]; }
    case 252: { const lb = meta; const len = b.readUIntLE(o, lb); o += lb; return [T.of('bytes', b.subarray(o, o + len).toString('hex')), o + len]; }
    case 18: { const [s, n] = datetime2(b, o, meta); return [T.of('time', s), n]; }
    default: throw new Unsupported(`column type ${type} is not decoded by this reader`);
  }
}

/** One row image: `present` marks the columns the event carries (all of them under binlog_row_image=FULL). */
function image(b: Buffer, o: number, tm: TableMap, present: boolean[]): [Value[], number] {
  const np = present.filter(Boolean).length;
  const nullBits = b.subarray(o, o + ((np + 7) >> 3)); o += (np + 7) >> 3;
  const out: Value[] = []; let k = 0;
  for (let i = 0; i < tm.types.length; i++) {
    if (!present[i]) { out.push(T.absent); continue; }
    const isNull = ((nullBits[k >> 3]! >> (k & 7)) & 1) === 1; k++;
    if (isNull) { out.push(T.null); continue; }
    const [v, n] = decodeValue(b, o, tm.types[i]!, tm.meta[i]!); out.push(v); o = n;
  }
  return [out, o];
}

export interface RowsEvent { tableId: number; kind: 'insert' | 'update' | 'delete'; rows: { before?: Value[]; after?: Value[] }[] }

export function parseRows(b: Buffer, type: number, tms: Map<number, TableMap>, end: number): RowsEvent {
  const v2 = type === EV.WRITE_V2 || type === EV.UPDATE_V2 || type === EV.DELETE_V2;
  const kind = type === EV.WRITE_V1 || type === EV.WRITE_V2 ? 'insert' : type === EV.UPDATE_V1 || type === EV.UPDATE_V2 ? 'update' : 'delete';
  const c = new Cursor(b, 19);
  const tableId = c.u48(); c.u16();
  if (v2) { const extra = c.u16(); c.o += extra - 2; }
  const n = c.lenenc();
  const bm = (): boolean[] => { const raw = c.bytes((n + 7) >> 3); return Array.from({ length: n }, (_, i) => ((raw[i >> 3]! >> (i & 7)) & 1) === 1); };
  const b1 = bm(); const b2 = kind === 'update' ? bm() : b1;
  const tm = tms.get(tableId);
  if (!tm) throw new Error('rows event for an unmapped table id ' + tableId);
  const rows: RowsEvent['rows'] = []; let o = c.o;
  while (o < end) {
    if (kind === 'insert') { const [a, n2] = image(b, o, tm, b1); rows.push({ after: a }); o = n2; }
    else if (kind === 'delete') { const [a, n2] = image(b, o, tm, b1); rows.push({ before: a }); o = n2; }
    else { const [x, n2] = image(b, o, tm, b1); const [y, n3] = image(b, n2, tm, b2); rows.push({ before: x, after: y }); o = n3; }
  }
  return { tableId, kind, rows };
}

export interface QueryEvent { threadId: number; execTime: number; db: string; errorCode: number; sql: string }
export function parseQuery(b: Buffer, end: number): QueryEvent {
  const c = new Cursor(b, 19);
  const threadId = c.u32(); const execTime = c.u32(); const dbl = c.u8(); const errorCode = c.u16(); const svl = c.u16();
  c.o += svl; const db = c.bytes(dbl).toString('utf8'); c.o += 1;
  return { threadId, execTime, db, errorCode, sql: b.subarray(c.o, end).toString('utf8') };
}
