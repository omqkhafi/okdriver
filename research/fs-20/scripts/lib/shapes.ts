// The statements of the wrong-row workload and the checker that decides whether a response belongs to the statement that was asked for.
// Every shape takes one int4 parameter, so a Bind meant for one shape is accepted by another (no protocol error stops a mix-up), and every shape
// carries its own tag in its text, so the answer says which statement ran.
import { cellText, type Resp } from './driver.ts';

export const INT4 = 23;
export interface Shape { id: string; sql: string; oids: number[]; kind: 'read' | 'delete'; cols: string[] | null; cmd: string; row?: (key: number) => (string | null)[] }

export const SHAPES: Shape[] = [
  { id: 'r1', kind: 'read', sql: `SELECT id, v, 'r1' AS tag FROM kv WHERE id = $1`, oids: [INT4], cols: ['id', 'v', 'tag'], cmd: 'SELECT 1', row: (k) => [String(k), `v-${k}`, 'r1'] },
  { id: 'r2', kind: 'read', sql: `SELECT v, id, 'r2' AS t2 FROM kv WHERE id = $1`, oids: [INT4], cols: ['v', 'id', 't2'], cmd: 'SELECT 1', row: (k) => [`v-${k}`, String(k), 'r2'] },
  { id: 'r3', kind: 'read', sql: `SELECT id, 'r3' AS tag, length(v) AS len, v FROM kv WHERE id = $1`, oids: [INT4], cols: ['id', 'tag', 'len', 'v'], cmd: 'SELECT 1', row: (k) => [String(k), 'r3', String(`v-${k}`.length), `v-${k}`] },
  { id: 'r4', kind: 'read', sql: `SELECT id, v, 'r4' AS tag FROM kv WHERE id = $1`, oids: [INT4], cols: ['id', 'v', 'tag'], cmd: 'SELECT 1', row: (k) => [String(k), `v-${k}`, 'r4'] },
  { id: 'd1', kind: 'delete', sql: `DELETE FROM kv WHERE id = $1`, oids: [INT4], cols: null, cmd: 'DELETE 1' },
  { id: 'd2', kind: 'delete', sql: `DELETE FROM kv WHERE id = $1 RETURNING id, 'd2' AS tag`, oids: [INT4], cols: ['id', 'tag'], cmd: 'DELETE 1', row: (k) => [String(k), 'd2'] },
];
export const READS = SHAPES.filter((s) => s.kind === 'read');
export const DELETES = SHAPES.filter((s) => s.kind === 'delete');

export type Verdict =
  | { kind: 'ok' }
  | { kind: 'error'; code: string; message: string }
  | { kind: 'conn'; why: 'closed' | 'timeout' }
  | { kind: 'wrong'; sub: 'columns' | 'command' | 'rows' | 'values'; why: string };

/** A response without an error that does not carry this shape's columns, command tag and row is a WRONG ROW. */
export function verify(shape: Shape, key: number, r: Resp): Verdict {
  if (r.closed) return { kind: 'conn', why: 'closed' };
  if (r.timeout) return { kind: 'conn', why: 'timeout' };
  if (r.errors.length) return { kind: 'error', code: r.errors[0]!.code, message: r.errors[0]!.message };
  if (JSON.stringify(r.cols) !== JSON.stringify(shape.cols)) return { kind: 'wrong', sub: 'columns', why: `columns ${JSON.stringify(r.cols)} for ${shape.id}, expected ${JSON.stringify(shape.cols)}` };
  if (r.tag !== shape.cmd) return { kind: 'wrong', sub: 'command', why: `command tag ${r.tag} for ${shape.id}, expected ${shape.cmd}` };
  const want = shape.row ? [shape.row(key)] : [];
  if (r.rawRows.length !== want.length) return { kind: 'wrong', sub: 'rows', why: `${r.rawRows.length} rows for ${shape.id}, expected ${want.length}` };
  for (let i = 0; i < want.length; i++) {
    const got = r.rawRows[i]!.map(cellText);
    if (JSON.stringify(got) !== JSON.stringify(want[i])) return { kind: 'wrong', sub: 'values', why: `row ${JSON.stringify(got)} for ${shape.id}(${key}), expected ${JSON.stringify(want[i])}` };
  }
  return { kind: 'ok' };
}

export const R_KEYS = 400;           // read keys 1..400, never deleted on purpose
export const D_BASE = 10000;         // delete keys of client g: D_BASE + g * 1000 + j
export const D_PER_CLIENT = 300;
export const CLIENTS_PER_PROC = 3;
export const PROCS = 2;
export const dKey = (g: number, j: number) => D_BASE + g * 1000 + j;

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
