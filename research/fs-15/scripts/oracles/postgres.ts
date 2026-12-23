// psql (libpq, inside the server container), pg and postgres.js. Each returns the server's own text; the canonical
// form only undoes bytea hex and turns float text into bits.
import { createRequire } from 'node:module';
import { bytesCell, floatCell, parseFloatText, type Cell, type Result } from '../lib/canon.ts';
import { parsePsql, PSQL_NULL } from '../lib/parse.ts';
import { run } from '../lib/proc.ts';
import { DB, PASSWORD, PORTS, name } from '../lib/env.ts';
import type { Statement } from '../corpus.ts';
import type { Oracle } from './types.ts';

const require = createRequire(new URL('../../refclients/', import.meta.url));

export type TypeNames = Map<number, string>;
const clean = (t: string) => t.replace(/\(\d+(,\d+)?\)/, '').replace(/^bpchar/, 'character');

export function pgCell(type: string, text: Buffer | null): Cell {
  if (text === null) return null;
  if (type === 'bytea') {
    const s = text.toString('latin1');
    if (!/^\\x([0-9a-f]{2})*$/.test(s)) throw new Error('bytea text is not hex');
    return bytesCell(Buffer.from(s.slice(2), 'hex'));
  }
  if (type === 'real') return floatCell(4, parseFloatText(text.toString()));
  if (type === 'double precision') return floatCell(8, parseFloatText(text.toString()));
  return bytesCell(text);
}

const psqlArgs = (extra: string[]) => ['exec', '-i', '-e', 'PGCLIENTENCODING=UTF8', name('postgres'), 'psql', '-U', 'postgres', '-d', DB, '-X', '-v', 'VERBOSITY=sqlstate', '-v', 'ON_ERROR_STOP=1', ...extra];
const script = (s: Statement, last: string) => [...(s.setup ?? []).map((q) => q + ';'), last, ''].join('\n');

/** Type names as the server writes them, keyed by OID. */
export async function typeNames(): Promise<TypeNames> {
  const r = await run('docker', psqlArgs(['-qAt', '-F', '\t']), 'select oid, format_type(oid, null) from pg_type;\n');
  if (r.code !== 0) throw new Error(r.stderr);
  return new Map(r.stdout.toString().trim().split('\n').map((l) => { const [o, t] = l.split('\t'); return [Number(o), clean(t!)]; }));
}

export function psql(): Oracle {
  const exec = async (args: string[], input: string): Promise<Buffer | { code: string }> => {
    const r = await run('docker', psqlArgs(args), input);
    if (r.code === 0) return r.stdout;
    const m = /ERROR:\s+([0-9A-Z]{5})/.exec(r.stderr);
    if (!m) throw new Error(`psql: ${r.stderr.slice(0, 200)}`);
    return { code: m[1]! };
  };
  return {
    name: 'psql',
    async close() {},
    async run(s): Promise<Result> {
      if (s.kind === 'write') {
        const out = await exec(['-At'], script(s, s.sql + ';'));
        if (!Buffer.isBuffer(out)) return { kind: 'error', code: out.code };
        const tag = out.toString().trim().split('\n').at(-1)!;
        return { kind: 'done', affected: Number(tag.split(' ').at(-1)) };
      }
      const data = await exec(['-qAtz0', '-P', `null=${PSQL_NULL}`], script(s, s.sql + ';'));
      if (!Buffer.isBuffer(data)) return { kind: 'error', code: data.code };
      const desc = await exec(['-qAtz0'], script(s, s.sql + ' \\gdesc'));
      if (!Buffer.isBuffer(desc)) return { kind: 'error', code: desc.code };
      const d = parsePsql(desc, 2).map(([n, t]) => ({ name: n!.toString(), type: clean(t!.toString()) }));
      // With RETURNING, -q keeps the command tag out of the data.
      return { kind: 'rows', columns: d, rows: parsePsql(data, d.length).map((r) => r.map((c, i) => pgCell(d[i]!.type, c))) };
    },
  };
}

const connection = { host: '127.0.0.1', port: PORTS.postgres, user: 'postgres', password: PASSWORD, database: DB };
const named = (oid: number, types: TypeNames) => types.get(oid) ?? `oid ${oid}`;

export async function nodePg(types: TypeNames): Promise<Oracle> {
  const pg = require('pg');
  const c = new pg.Client(connection);
  c.on('error', () => {});
  await c.connect();
  return {
    name: 'pg',
    close: () => c.end(),
    async run(s): Promise<Result> {
      try {
        for (const q of s.setup ?? []) await c.query(q);
        const r = await c.query({ text: s.sql, rowMode: 'array', types: { getTypeParser: () => (v: string) => v } });
        if (s.kind === 'write') return { kind: 'done', affected: r.rowCount };
        const columns = r.fields.map((f: any) => ({ name: f.name, type: named(f.dataTypeID, types) }));
        return { kind: 'rows', columns, rows: r.rows.map((row: (string | null)[]) => row.map((v, i) => pgCell(columns[i].type, v === null ? null : Buffer.from(v, 'utf8')))) };
      } catch (e: any) {
        if (!/^[0-9A-Z]{5}$/.test(e.code ?? '')) throw e;
        return { kind: 'error', code: e.code };
      }
    },
  };
}

export async function postgresJs(types: TypeNames): Promise<Oracle> {
  const m = require('postgres');
  const postgres = m.default ?? m;
  const sql = postgres({ ...connection, max: 1, onnotice: () => {} });
  await sql`select 1`;
  return {
    name: 'postgres.js',
    close: () => sql.end({ timeout: 5 }),
    async run(s): Promise<Result> {
      try {
        for (const q of s.setup ?? []) await sql.unsafe(q);
        const r = await sql.unsafe(s.sql).raw();
        if (s.kind === 'write') return { kind: 'done', affected: r.count };
        const columns = (r.columns ?? []).map((f: any) => ({ name: f.name, type: named(f.type, types) }));
        return { kind: 'rows', columns, rows: [...r].map((row: any) => row.map((v: Buffer | null, i: number) => pgCell(columns[i].type, v))) };
      } catch (e: any) {
        if (!/^[0-9A-Z]{5}$/.test(e.code ?? '')) throw e;
        return { kind: 'error', code: e.code };
      }
    },
  };
}
