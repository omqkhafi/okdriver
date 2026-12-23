// The mysql or mariadb command line client (inside the server container), mysql2 and the mariadb connector.
// Drivers hand back the text protocol's bytes through typeCast, so none of their value decoders runs.
import { createRequire } from 'node:module';
import { bytesCell, floatCell, parseFloatText, type Cell, type Column, type Result } from '../lib/canon.ts';
import { parseBatch, parseColumnInfo, parseXmlNulls } from '../lib/parse.ts';
import { run } from '../lib/proc.ts';
import { DB, PASSWORD, PORTS, name } from '../lib/env.ts';
import type { Statement } from '../corpus.ts';
import type { Oracle } from './types.ts';

const require = createRequire(new URL('../../refclients/', import.meta.url));
type Server = 'mysql' | 'mariadb';

const TYPE: Record<number, string> = {
  0: 'DECIMAL', 1: 'TINY', 2: 'SHORT', 3: 'LONG', 4: 'FLOAT', 5: 'DOUBLE', 6: 'NULL', 7: 'TIMESTAMP', 8: 'LONGLONG', 9: 'INT24',
  10: 'DATE', 11: 'TIME', 12: 'DATETIME', 13: 'YEAR', 15: 'VARCHAR', 16: 'BIT', 245: 'JSON', 246: 'NEWDECIMAL', 247: 'ENUM',
  248: 'SET', 249: 'TINY_BLOB', 250: 'MEDIUM_BLOB', 251: 'LONG_BLOB', 252: 'BLOB', 253: 'VAR_STRING', 254: 'STRING', 255: 'GEOMETRY',
};
const NUMERIC = new Set(['TINY', 'SHORT', 'LONG', 'INT24', 'LONGLONG', 'FLOAT', 'DOUBLE', 'NEWDECIMAL', 'DECIMAL', 'YEAR']);
const UNSIGNED = 32;
/** Column type: the protocol's type name, unsigned for numbers, binary for the binary collation. */
export const myType = (type: string, unsigned: boolean, collation: number): string =>
  type + (unsigned && NUMERIC.has(type) ? ' unsigned' : '') + (collation === 63 ? ' binary' : '');

export function myCell(type: string, b: Buffer | null): Cell {
  if (b === null) return null;
  if (type.startsWith('FLOAT')) return floatCell(4, parseFloatText(b.toString()));
  if (type.startsWith('DOUBLE')) return floatCell(8, parseFloatText(b.toString()));
  return bytesCell(b);
}

export function cli(server: Server): Oracle {
  const args = (extra: string[]) => ['exec', '-i', '-e', `MYSQL_PWD=${PASSWORD}`, name(server), server, '-uroot', DB, '--default-character-set=utf8mb4', ...extra];
  const exec = async (extra: string[], input: string): Promise<Buffer | { code: string }> => {
    const r = await run('docker', args(extra), input);
    if (r.code === 0) return r.stdout;
    const m = /ERROR (\d+) \((\w{5})\)/.exec(r.stderr);
    if (!m) throw new Error(`${server}: ${r.stderr.slice(0, 200)}`);
    return { code: `${m[1]}/${m[2]}` };
  };
  return {
    name: `${server}-cli`,
    async close() {},
    async run(s): Promise<Result> {
      // Setup statements print nothing in batch mode, so the only output belongs to the statement itself.
      const script = [...(s.setup ?? []), s.sql].map((q) => q.replace(/\n/g, ' ') + ';').join('\n') + '\n';
      if (s.kind === 'write') {
        const out = await exec(['--batch', '-N'], script + 'select row_count();\n');
        return Buffer.isBuffer(out) ? { kind: 'done', affected: Number(out.toString().trim()) } : { kind: 'error', code: out.code };
      }
      const batch = await exec(['--batch', '--binary-mode'], script);
      if (!Buffer.isBuffer(batch)) return { kind: 'error', code: batch.code };
      const info = await exec(['--column-type-info', '-t', '--binary-mode'], script);
      const xml = await exec(['--xml', '--binary-mode'], script);
      if (!Buffer.isBuffer(info) || !Buffer.isBuffer(xml)) throw new Error(`${server}: a repeated statement failed`);
      const columns: Column[] = parseColumnInfo(info).map((c) => ({ name: c.name, type: myType(c.type, c.flags.includes('UNSIGNED'), c.collation) }));
      const data = parseBatch(batch).rows;
      const nulls = parseXmlNulls(xml);
      if (nulls.length !== data.length) throw new Error(`${server}: xml has ${nulls.length} rows, batch ${data.length}`);
      return { kind: 'rows', columns, rows: data.map((r, i) => r.map((v, j) => myCell(columns[j]!.type, nulls[i]![j] ? null : v))) };
    },
  };
}

const connection = (server: Server) => ({ host: '127.0.0.1', port: PORTS[server], user: 'root', password: PASSWORD, database: DB });
const vendor = (e: any): Result => {
  if (typeof e.errno !== 'number' || e.errno <= 0 || !e.sqlState) throw e;
  return { kind: 'error', code: `${e.errno}/${e.sqlState}` };
};

export async function mysql2(server: Server): Promise<Oracle> {
  const m = require('mysql2/promise');
  const c = await m.createConnection({ ...connection(server), charset: 'utf8mb4' });
  c.on?.('error', () => {});
  return {
    name: 'mysql2',
    close: () => c.end(),
    async run(s): Promise<Result> {
      try {
        for (const q of s.setup ?? []) await c.query(q);
        const [r, fields] = await c.query({ sql: s.sql, rowsAsArray: true, typeCast: (f: any) => f.buffer() });
        if (s.kind === 'write') return { kind: 'done', affected: r.affectedRows };
        const columns: Column[] = fields.map((f: any) => ({ name: f.name, type: myType(TYPE[f.columnType] ?? String(f.columnType), (f.flags & UNSIGNED) !== 0, f.characterSet) }));
        return { kind: 'rows', columns, rows: r.map((row: (Buffer | null)[]) => row.map((v, i) => myCell(columns[i]!.type, v))) };
      } catch (e) { return vendor(e); }
    },
  };
}

export async function mariadbConnector(server: Server): Promise<Oracle> {
  const m = require('mariadb');
  const c = await m.createConnection({ ...connection(server), charset: 'utf8mb4', allowPublicKeyRetrieval: true });
  return {
    name: 'mariadb-connector',
    close: () => c.end(),
    async run(s): Promise<Result> {
      try {
        for (const q of s.setup ?? []) await c.query(q);
        const r = await c.query({ sql: s.sql, rowsAsArray: true, metaAsArray: true, typeCast: (col: any) => col.buffer() });
        // With metaAsArray an OK packet comes back as [packet, undefined].
        if (s.kind === 'write') return { kind: 'done', affected: (Array.isArray(r) ? r[0] : r).affectedRows };
        const [data, meta] = r;
        const columns: Column[] = meta.map((f: any) => ({ name: f.name(), type: myType(TYPE[f.columnType] ?? String(f.columnType), (f.flags & UNSIGNED) !== 0, f.collation.index) }));
        return { kind: 'rows', columns, rows: data.map((row: (Buffer | null)[]) => row.map((v, i) => myCell(columns[i]!.type, v))) };
      } catch (e) { return vendor(e); }
    },
  };
}
