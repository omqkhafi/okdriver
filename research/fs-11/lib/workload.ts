// The seeded logical workload, generated once and rendered per engine. Row ids: 1..8 hand-made, 200+ random,
// 900+ rolled back (must never appear in any stream), 99999 the last committed transaction.
import type { Engine } from './types.ts';

export interface Row { id: number; name: string | null; qty: number | null; price: string | null; seen: string | null; doc: string | null; note?: string | null }
export type Table = 'item' | 'item_full';
export type Op =
  | { k: 'insert'; table: Table; rows: Row[] }
  | { k: 'update'; table: Table; key: number; set: Partial<Row> }
  | { k: 'delete'; table: Table; key: number }
  | { k: 'bulkInc'; table: Table };
export type Step =
  | { k: 'txn'; ops: Op[]; end: 'commit' | 'rollback'; auto?: boolean; label: string }
  | { k: 'ddl' }
  | { k: 'rotate' };

const mulberry32 = (a: number) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const NAMES = ['alpha', 'beta', 'café 日本', 'gamma delta', 'ünïcode', 'x', "o'brien", 'plain text'];
const hex = (s: string) => Buffer.from(s, 'utf8').toString('hex');

export function generate(seed: number): Step[] {
  const rnd = mulberry32(seed);
  const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const ascii = (n: number) => { let s = ''; for (let i = 0; i < n; i++) s += ALNUM[Math.floor(rnd() * ALNUM.length)]; return s; };
  const price = () => `${int(0, 99999)}.${String(int(0, 99)).padStart(2, '0')}`;
  const seen = () => `20${int(20, 26)}-${String(int(1, 12)).padStart(2, '0')}-${String(int(1, 28)).padStart(2, '0')} ${String(int(0, 23)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}`;
  let hasNote = false;
  const state: Record<Table, Map<number, Row>> = { item: new Map(), item_full: new Map() };
  const steps: Step[] = [];
  let nextId = 200;
  const mkRow = (id: number, docKind: 'none' | 'small' | 'mid' | 'large' | 'huge' | 'binary' = 'none'): Row => {
    const doc = docKind === 'none' ? null : docKind === 'small' ? hex(ascii(int(8, 60))) : docKind === 'mid' ? hex(ascii(3000)) : docKind === 'large' ? hex(ascii(20000)) : docKind === 'huge' ? hex(ascii(200000)) : '00ff41';
    const r: Row = { id, name: rnd() < 0.1 ? null : pick(NAMES), qty: rnd() < 0.1 ? null : int(0, 1000), price: rnd() < 0.15 ? null : price(), seen: rnd() < 0.15 ? null : seen(), doc };
    if (hasNote) r.note = rnd() < 0.3 ? null : pick(NAMES);
    return r;
  };
  const apply = (op: Op) => {
    const m = state[op.table];
    if (op.k === 'insert') for (const r of op.rows) m.set(r.id, { ...r });
    else if (op.k === 'update') { const r = m.get(op.key)!; const nr = { ...r, ...op.set }; if (op.set.id !== undefined) m.delete(op.key); m.set(nr.id, nr); }
    else if (op.k === 'delete') m.delete(op.key);
    else for (const r of m.values()) if (r.qty !== null) r.qty += 1;
  };
  const txn = (label: string, ops: Op[], end: 'commit' | 'rollback' = 'commit', auto = false) => {
    if (end === 'commit') {
      // state is applied op by op so later ops of the same transaction see earlier ones
      for (const o of ops) apply(o);
    }
    steps.push({ k: 'txn', ops, end, auto, label });
  };
  const applyNow = (ops: Op[]) => { for (const o of ops) apply(o); };

  // --- hand-made transactions ---
  txn('multi-row insert', [{ k: 'insert', table: 'item', rows: [1, 2, 3, 4, 5].map((i) => mkRow(i, i === 5 ? 'small' : 'none')) }]);
  txn('large insert (TOAST/BLOB)', [{ k: 'insert', table: 'item', rows: [mkRow(6, 'large')] }, { k: 'insert', table: 'item_full', rows: [mkRow(6, 'large')] }]);
  txn('update leaves the large value untouched', [{ k: 'update', table: 'item', key: 6, set: { qty: 4242 } }, { k: 'update', table: 'item_full', key: 6, set: { qty: 4242 } }]);
  txn('key change', [{ k: 'update', table: 'item', key: 6, set: { id: 106 } }, { k: 'update', table: 'item_full', key: 6, set: { id: 106, name: 'moved' } }]);
  txn('deletes', [{ k: 'delete', table: 'item', key: 2 }, { k: 'delete', table: 'item', key: 3 }, { k: 'delete', table: 'item_full', key: 106 }]);
  // rolled back: the writes are real on the server and absent from every log
  steps.push({ k: 'txn', label: 'rolled back 1', end: 'rollback', ops: [{ k: 'insert', table: 'item', rows: [mkRow(900), mkRow(901, 'small')] }, { k: 'update', table: 'item', key: 1, set: { name: 'ROLLED' } }, { k: 'delete', table: 'item', key: 4 }] });
  txn('binary value, autocommit', [{ k: 'insert', table: 'item', rows: [mkRow(7, 'binary')] }], 'commit', true);
  txn('bulk update, many rows in one statement', [{ k: 'bulkInc', table: 'item' }]);
  const randomTxn = (label: string, lo: number, hi: number) => {
    const ops: Op[] = [];
    const n = int(1, 4);
    for (let i = 0; i < n; i++) {
      const table: Table = rnd() < 0.7 ? 'item' : 'item_full';
      const m = state[table];
      const keys = [...m.keys()].filter((k) => k < 900);
      const r = rnd();
      let op: Op;
      if (r < 0.4 || keys.length < 2) op = { k: 'insert', table, rows: [mkRow(nextId++, pick(['none', 'none', 'small', 'small', 'mid'] as const))] };
      else if (r < 0.75) {
        const key = pick(keys);
        const set: Partial<Row> = {};
        if (rnd() < 0.7) set.qty = int(0, 1000);
        if (rnd() < 0.4) set.name = pick(NAMES);
        if (rnd() < 0.3) set.price = price();
        if (rnd() < 0.2) set.seen = seen();
        if (rnd() < 0.15) set.doc = hex(ascii(int(8, 60)));
        if (hasNote && rnd() < 0.5) set.note = pick(NAMES);
        if (Object.keys(set).length === 0) set.qty = int(0, 1000);
        op = { k: 'update', table, key, set };
      } else if (r < 0.85) { const key = pick(keys); op = { k: 'update', table, key, set: { id: nextId++, qty: int(0, 1000) } }; }
      else op = { k: 'delete', table, key: pick(keys) };
      applyNow([op]); ops.push(op);
    }
    void lo; void hi;
    steps.push({ k: 'txn', ops, end: 'commit', label });
  };
  for (let i = 0; i < 14; i++) randomTxn(`random ${i}`, 0, 0);
  steps.push({ k: 'txn', label: 'rolled back 2', end: 'rollback', ops: [{ k: 'update', table: 'item_full', key: [...state.item_full.keys()][0] ?? 1, set: { name: 'ROLLED' } }, { k: 'insert', table: 'item_full', rows: [mkRow(902)] }] });
  steps.push({ k: 'ddl' });
  hasNote = true;
  txn('after the ALTER: insert with the new column', [{ k: 'insert', table: 'item', rows: [mkRow(8, 'huge'), mkRow(nextId++, 'small')] }]);
  txn('after the ALTER: update of the new column', [{ k: 'update', table: 'item', key: [...state.item.keys()].find((k) => k < 900)!, set: { note: 'added later' } }]);
  for (let i = 0; i < 13; i++) randomTxn(`random ${14 + i}`, 0, 0);
  steps.push({ k: 'txn', label: 'rolled back 3', end: 'rollback', ops: [{ k: 'insert', table: 'item', rows: [mkRow(903, 'mid')] }] });
  steps.push({ k: 'rotate' });
  for (let i = 0; i < 10; i++) randomTxn(`random ${27 + i}`, 0, 0);
  txn('last transaction', [{ k: 'insert', table: 'item', rows: [mkRow(99999)] }]);
  return steps;
}

export const committedTxnCount = (steps: Step[]): number => steps.filter((s) => s.k === 'txn' && s.end === 'commit').length;

// ---------------------------------------------------------------- rendering
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
function lit(engine: Engine, col: string, v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (col === 'doc') return engine === 'postgres' ? `'\\x${v}'` : `X'${v}'`;
  if (typeof v === 'number') return String(v);
  if (col === 'price') return String(v);
  return q(String(v));
}
const COLS = ['id', 'name', 'qty', 'price', 'seen', 'doc'];

function renderOp(engine: Engine, op: Op, withNote: boolean): string {
  if (op.k === 'insert') {
    const cols = op.table === 'item' && withNote ? [...COLS, 'note'] : COLS;
    const vals = op.rows.map((r) => `(${cols.map((c) => lit(engine, c, (r as any)[c])).join(',')})`).join(',');
    return `INSERT INTO ${op.table} (${cols.join(',')}) VALUES ${vals};`;
  }
  if (op.k === 'update') return `UPDATE ${op.table} SET ${Object.entries(op.set).map(([c, v]) => `${c}=${lit(engine, c, v)}`).join(', ')} WHERE id=${op.key};`;
  if (op.k === 'delete') return `DELETE FROM ${op.table} WHERE id=${op.key};`;
  return `UPDATE ${op.table} SET qty = qty + 1 WHERE qty IS NOT NULL;`;
}

export const ddlSql = (engine: Engine): string => (engine === 'postgres' ? 'ALTER TABLE item ADD COLUMN note text;' : 'ALTER TABLE item ADD COLUMN note VARCHAR(40);');

/** Splits at the ddl step: part A is rendered without the new column, part B with it (for table item). */
export function renderScripts(engine: Engine, steps: Step[]): { partA: string; partB: string } {
  const out: string[][] = [[], []];
  let part = 0;
  const begin = engine === 'postgres' ? 'BEGIN;' : 'START TRANSACTION;';
  for (const s of steps) {
    if (s.k === 'ddl') { part = 1; out[1]!.push(ddlSql(engine)); continue; }
    if (s.k === 'rotate') { out[part]!.push(engine === 'postgres' ? 'SELECT pg_switch_wal();' : 'FLUSH BINARY LOGS;'); continue; }
    const body = s.ops.map((o) => renderOp(engine, o, part === 1));
    if (s.auto) out[part]!.push(...body);
    else out[part]!.push(begin, ...body, s.end === 'commit' ? 'COMMIT;' : 'ROLLBACK;');
  }
  return { partA: out[0]!.join('\n') + '\n', partB: out[1]!.join('\n') + '\n' };
}

export function schemaSql(engine: Engine): string {
  if (engine === 'postgres') {
    return `CREATE TABLE item (id int PRIMARY KEY, name text, qty int, price numeric(10,2), seen timestamp(0), doc bytea);
CREATE TABLE item_full (id int PRIMARY KEY, name text, qty int, price numeric(10,2), seen timestamp(0), doc bytea);
ALTER TABLE item_full REPLICA IDENTITY FULL;
CREATE PUBLICATION fs11pub FOR TABLE item, item_full;
`;
  }
  const t = (n: string) => `CREATE TABLE fs11.${n} (id INT PRIMARY KEY, name VARCHAR(40), qty INT, price DECIMAL(10,2), seen DATETIME, doc LONGBLOB) ENGINE=InnoDB;`;
  return `${t('item')}\n${t('item_full')}\nUSE fs11;\n`;
}
