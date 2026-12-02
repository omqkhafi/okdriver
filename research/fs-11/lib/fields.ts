// Field-by-field comparison of one clean (uncut) delivered stream with the oracle: the evidence the core rule is applied to.
import type { TxnC, OpC } from './oracle.ts';
import { groupDeliveries, groupOps, posText, type Delivery } from './canon.ts';
import type { CommitEvent, CommonEvent, RelationEvent, RowEvent } from './types.ts';
import { cell } from './types.ts';

export interface FieldResult { checked: number; mismatch: number; shown: boolean; note?: string; examples?: string[] }
export type FieldMap = Record<string, FieldResult>;

const isRow = (e: CommonEvent): e is RowEvent => e.kind === 'insert' || e.kind === 'update' || e.kind === 'delete';
const placeholder = (c: string) => c === 'UNCHANGED' || c === 'ABSENT';

export function checkFields(engine: string, oracle: TxnC[], ds: Delivery[], catalogA: string, catalogB: string, heartbeatFramesOnWire: number): { fields: FieldMap; intent: Record<string, unknown>; alignment: string } {
  const { groups, heartbeats } = groupDeliveries(ds);
  const complete = groups.filter((g) => g.complete);
  const f = (shown = true): FieldResult => ({ checked: 0, mismatch: 0, shown });
  const F: FieldMap = {};
  const miss = (id: string, text: string) => { const r = F[id]!; r.mismatch++; (r.examples ??= []).length < 3 && r.examples.push(text.slice(0, 160)); };
  for (const id of ['kind.sequence', 'txn.id', 'commit.time', 'row.table', 'row.after.values', 'row.after.complete', 'row.before.key', 'row.before.full', 'row.columns.names', 'relation.marker', 'relation.table', 'relation.columns', 'heartbeat.event', 'event.position']) F[id] = f();
  const aligned = complete.length === oracle.length;
  const nA = catalogA.split(','); const nB = catalogB.split(',');
  let ddlIndex = oracle.findIndex((t) => t.ops.some((o) => o.op === 'ddl'));
  const pgStyle = engine === 'postgres';
  // PostgreSQL leaves no DDL transaction: the oracle's own column lists tell where the table changed shape
  const newShapeFrom = ddlIndex >= 0 ? ddlIndex + 1 : oracle.findIndex((t) => t.ops.some((o) => o.table.endsWith('.item') && o.names?.length === 7));
  // for PostgreSQL the DDL leaves no transaction: the shape changes at the first 7-column row of item
  const boundary = { lastOld: -1, firstNew: -1 };
  const flat: { txn: number; op: OpC; ev?: RowEvent }[] = [];
  for (let i = 0; i < Math.min(complete.length, oracle.length); i++) {
    const g = complete[i]!; const t = oracle[i]!;
    const ops = groupOps(g);
    const kinds = (os: OpC[]) => os.map((o) => o.op).join(',');
    F['kind.sequence']!.checked++; if (kinds(ops) !== kinds(t.ops) || g.events[0]!.kind !== 'begin' || g.events.at(-1)!.kind !== 'commit') F['kind.sequence']!.mismatch++;
    F['txn.id']!.checked++; if (g.id !== t.id) F['txn.id']!.mismatch++;
    const commit = g.events.at(-1) as CommitEvent;
    F['commit.time']!.checked++; if (commit.time !== t.time) F['commit.time']!.mismatch++;
    F['event.position']!.checked++; if (t.endPos !== undefined && posText(commit.pos) !== t.endPos) miss('event.position', `commit ${t.id}: reader ${posText(commit.pos)} oracle ${t.endPos}`);
    const rowEvs = g.events.filter(isRow);
    let ri = 0;
    for (let k = 0; k < Math.min(ops.length, t.ops.length); k++) {
      const a = ops[k]!; const o = t.ops[k]!;
      if (o.op === 'ddl') continue;
      const ev = rowEvs[ri++]!;
      flat.push({ txn: i, op: o, ev });
      F['row.table']!.checked++; if (a.table !== o.table) F['row.table']!.mismatch++;
      F['event.position']!.checked++; if (o.pos !== undefined && a.pos !== o.pos && !(o.posSet ?? []).includes(a.pos ?? '')) miss('event.position', `${o.op} ${o.table} in ${t.id}: reader ${a.pos} oracle ${o.pos}`);
      if (o.after) {
        F['row.after.complete']!.checked++; if (!a.after || a.after.some(placeholder)) F['row.after.complete']!.mismatch++;
        for (let c = 0; c < o.after.length; c++) {
          const x = a.after?.[c]; const y = o.after[c]!;
          if (x === undefined || placeholder(x) || placeholder(y)) { if (placeholder(y) !== placeholder(x ?? '')) { F['row.after.values']!.checked++; F['row.after.values']!.mismatch++; } continue; }
          F['row.after.values']!.checked++;
          if (x !== y && !(o.opaque && x.startsWith('bytes:') && y.startsWith('bytes:'))) F['row.after.values']!.mismatch++;
        }
        if (o.after.length === 6 && o.table.endsWith('.item') && ev) boundary.lastOld = flat.length - 1;
        if (o.after.length === 7 && o.table.endsWith('.item') && boundary.firstNew < 0) boundary.firstNew = flat.length - 1;
      }
      if (o.op === 'update' || o.op === 'delete') {
        F['row.before.full']!.checked++; if (!a.before || a.before.some(placeholder)) F['row.before.full']!.mismatch++;
        // the cells the oracle shows must be what the reader shows (placeholders are not values)
        const keyChange = o.op === 'delete' || (o.before && o.after && o.before[0] !== o.after[0]);
        if (keyChange) { F['row.before.key']!.checked++; if (!a.before || a.before[0] !== o.before?.[0]) miss('row.before.key', `${o.op} ${o.table} in ${t.id}: reader ${a.before?.[0]} oracle ${o.before?.[0]}`); }
        if (o.before && a.before) for (let c = 0; c < o.before.length; c++) { const y = o.before[c]!; if (placeholder(y)) continue; if (a.before[c] !== y && !(o.opaque && y.startsWith('bytes:'))) { miss('row.before.key', `${o.op} ${o.table} in ${t.id} col ${c}: reader ${a.before[c]?.slice(0, 30)} oracle ${y.slice(0, 30)}`); break; } }
      }
      // names: PostgreSQL's oracle prints them; for the MySQL family the catalogue snapshot (before / after the ALTER) is the oracle
      const full = o.table.endsWith('.item') ? (newShapeFrom >= 0 && i >= newShapeFrom ? nB : nA) : nA.slice(0, 6);
      // the names the oracle prints (PostgreSQL: test_decoding, a subset for a key-only old tuple) must sit at the same columns in the reader's list,
      // and the reader's whole list must be the catalogue's columns of that table at that point of the stream (the oracle for the MySQL family)
      const rn = ev.columns ?? [];
      const printedOk = !o.names || (o.names.join(',') === rn.filter((n) => o.names!.includes(n)).join(','));
      F['row.columns.names']!.checked++;
      if (!ev.columns || !printedOk || rn.join(',') !== full.join(',')) miss('row.columns.names', `${o.op} ${o.table} in ${t.id}: reader ${rn.join(',')} oracle ${o.names?.join(',') ?? '-'} catalogue ${full.join(',')}`);
    }
  }
  if (!aligned) { for (const k of Object.keys(F)) F[k]!.note = `delivered ${complete.length} complete groups, oracle has ${oracle.length}`; }
  // relation marker: between the last 6-column row and the first 7-column row of item, in stream order
  const stream: CommonEvent[] = complete.flatMap((g) => g.events);
  const rowAt = (ix: number) => flat[ix]?.ev;
  const iOld = rowAt(boundary.lastOld); const iNew = rowAt(boundary.firstNew);
  F['relation.marker']!.checked = 1; F['relation.table']!.checked = 1; F['relation.columns']!.checked = 1;
  if (iOld && iNew) {
    const a = stream.indexOf(iOld); const b = stream.indexOf(iNew);
    const rels = stream.slice(a + 1, b).filter((e): e is RelationEvent => e.kind === 'relation');
    // oracle side: the shape changes there (and for the MySQL family a ddl op stands between the two rows)
    const oracleBoundaryOk = pgStyle ? flat[boundary.lastOld]!.txn < flat[boundary.firstNew]!.txn : ddlIndex >= 0 && flat[boundary.lastOld]!.txn < ddlIndex && ddlIndex < flat[boundary.firstNew]!.txn;
    if (rels.length === 0 || !oracleBoundaryOk) F['relation.marker']!.mismatch = 1;
    const best = rels.find((r) => r.table?.name === 'item') ?? rels.at(-1);
    if (!best || !best.table || best.table.name !== 'item') F['relation.table']!.mismatch = 1;
    if (!best || !best.columns || best.columns.join(',') !== nB.join(',')) F['relation.columns']!.mismatch = 1;
  } else { F['relation.marker']!.mismatch = 1; F['relation.table']!.mismatch = 1; F['relation.columns']!.mismatch = 1; F['relation.marker']!.note = 'no row boundary found'; }
  F['heartbeat.event']!.checked = heartbeatFramesOnWire; F['heartbeat.event']!.shown = heartbeatFramesOnWire > 0;
  F['heartbeat.event']!.mismatch = Math.abs(heartbeats - heartbeatFramesOnWire);
  F['heartbeat.event']!.note = `events ${heartbeats}, frames on the wire ${heartbeatFramesOnWire}`;
  // intent check for the one binary row (mysqlbinlog prints raw bytes, so the oracle cannot judge it)
  const bin = stream.find((e): e is RowEvent => isRow(e) && e.kind === 'insert' && e.table.name === 'item' && e.after?.[0]?.t === 'int' && (e.after[0] as any).v === '7');
  const intent = { binaryRowDoc: bin?.after ? cell(bin.after[5]!) : null, expected: 'bytes:00ff41', ok: bin?.after ? cell(bin.after[5]!) === 'bytes:00ff41' : false };
  return { fields: F, intent, alignment: aligned ? 'aligned' : 'NOT aligned' };
}
