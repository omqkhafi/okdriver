// Canonical form of delivered events, grouping of a delivered stream into transactions, and the resume checks.
import type { CommonEvent, Position } from './types.ts';
import { cell } from './types.ts';
import type { OpC, TxnC } from './oracle.ts';

export const posText = (p: Position): string => (p.engine === 'postgres' ? p.lsn : `${p.file}:${p.offset}`);

export interface Group { id: string | null; complete: boolean; hasBegin: boolean; events: CommonEvent[]; conn: number }

/** One entry of the delivered stream: what the reader handed to the consumer in one call, and on which connection. */
export interface Delivery { conn: number; events: CommonEvent[] }

export function toOp(e: CommonEvent): OpC | null {
  if (e.kind === 'insert' || e.kind === 'update' || e.kind === 'delete') {
    return { op: e.kind, table: `${e.table.schema}.${e.table.name}`, before: e.before ? e.before.map(cell) : null, after: e.after ? e.after.map(cell) : null, names: e.columns, pos: posText(e.pos) };
  }
  if (e.kind === 'relation' && typeof e.ext['ddl'] === 'string') return { op: 'ddl', table: '', before: null, after: null, text: e.ext['ddl'] as string };
  return null;
}

/** Splits the delivered stream into groups. A group is complete only if it is begin ... commit with the same id. */
export function groupDeliveries(ds: Delivery[]): { groups: Group[]; heartbeats: number; relations: number } {
  const groups: Group[] = []; let cur: Group | null = null; let heartbeats = 0; let relations = 0; let lastConn = -1;
  const close = () => { if (cur) { groups.push(cur); cur = null; } };
  for (const d of ds) {
    if (d.conn !== lastConn) { close(); lastConn = d.conn; }
    for (const e of d.events) {
      if (e.kind === 'heartbeat') { heartbeats++; continue; }
      if (e.kind === 'begin') { close(); cur = { id: e.txn.id, complete: false, hasBegin: true, events: [e], conn: d.conn }; continue; }
      if (!cur) cur = { id: null, complete: false, hasBegin: false, events: [], conn: d.conn };
      cur.events.push(e);
      if (e.kind === 'relation') relations++;
      if (e.kind === 'commit') { if (cur.id === null) cur.id = e.txn.id; cur.complete = cur.hasBegin && cur.id === e.txn.id; close(); }
    }
  }
  close();
  return { groups, heartbeats, relations };
}

export const groupOps = (g: Group): OpC[] => g.events.map(toOp).filter((x): x is OpC => x !== null);
const opKey = (o: OpC) => JSON.stringify([o.op, o.table, o.before, o.after, o.text ?? null]);

/** Do two ops agree? `opaque` oracle values (raw bytes in mysqlbinlog's text) are compared by shape only. */
export function opEqual(reader: OpC, oracle: OpC, byOrdinal = true): boolean {
  void byOrdinal;
  if (reader.op !== oracle.op || reader.table !== oracle.table) return false;
  if (reader.op === 'ddl') return (reader.text ?? '').replace(/\s+/g, ' ').trim() === (oracle.text ?? '').replace(/\s+/g, ' ').trim();
  const eq = (a: string[] | null, b: string[] | null) => {
    if (a === null || b === null) return a === b;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      if (oracle.opaque && a[i]!.startsWith('bytes:') && b[i]!.startsWith('bytes:')) continue; // raw bytes: checked against the seeded intent instead
      return false;
    }
    return true;
  };
  return eq(reader.before, oracle.before) && eq(reader.after, oracle.after);
}

export interface StreamCounts { lost: number; duplicate: number; partial: number; corrupt: number; order: number; rolledBackLeak: number; deliveredGroups: number; completeGroups: number }

export function compareStream(oracle: TxnC[], ds: Delivery[]): StreamCounts {
  const { groups } = groupDeliveries(ds);
  const byId = new Map(oracle.map((t) => [t.id, t]));
  const seen = new Set<string>(); const firstOrder: string[] = [];
  let duplicate = 0, partial = 0, corrupt = 0, rolledBackLeak = 0, complete = 0;
  for (const g of groups) {
    for (const e of g.events) {
      if (e.kind === 'insert' || e.kind === 'update' || e.kind === 'delete') {
        for (const img of [e.before, e.after]) { const first = img?.[0]; if (first && first.t === 'int' && Number(first.v) >= 900 && Number(first.v) <= 905) rolledBackLeak++; }
      }
    }
    if (!g.complete) { partial++; continue; }
    complete++;
    const t = g.id !== null ? byId.get(g.id) : undefined;
    if (!t) { corrupt++; continue; }
    if (seen.has(g.id!)) duplicate++; else { seen.add(g.id!); firstOrder.push(g.id!); }
    const ops = groupOps(g);
    const expect = t.ops;
    let ok = ops.length === expect.length;
    if (ok) for (let i = 0; i < ops.length; i++) if (!opEqual(ops[i]!, expect[i]!)) { ok = false; break; }
    // the row-event count of a complete group must equal the oracle's: fewer is a partial transaction
    const rows = g.events.filter((e) => e.kind === 'insert' || e.kind === 'update' || e.kind === 'delete').length;
    const oracleRows = expect.filter((o) => o.op !== 'ddl').length;
    if (rows !== oracleRows) partial++;
    else if (!ok) corrupt++;
  }
  const lost = oracle.filter((t) => !seen.has(t.id)).length;
  const idx = new Map(oracle.map((t, i) => [t.id, i]));
  let order = 0; let prev = -1;
  for (const id of firstOrder) { const i = idx.get(id)!; if (i < prev) order++; prev = Math.max(prev, i); }
  return { lost, duplicate, partial, corrupt, order, rolledBackLeak, deliveredGroups: groups.length, completeGroups: complete };
}
void opKey;
