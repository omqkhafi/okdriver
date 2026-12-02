// Starts PostgreSQL 19.0 in Docker, builds one table per cell inside the server, and captures what the server sends for the same rows as text and as binary
// DataRow messages (extended protocol, result format codes 0 and 1), the RowDescription OIDs, and a reference value for every cell computed by the server itself
// (psql running SQL). Writes fixtures/pg19.json.gz. Usage: node capture.ts [--keep]
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PgConn } from './lib/pg/client.ts';
import { bind, describe, execute, parse, sync, u8, decodeRowDescription } from './lib/pg/wire.ts';
import { CELLS, OIDS } from './lib/plan.ts';
import { BENCH_ROWS, refExpr, tableName, tableSql } from './lib/gensql.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const NAME = 'fs09-pg';
const PORT = 25919;
const IMAGE = 'mirror.gcr.io/library/postgres:19.0';
const PASSWORD = 'fs09-throwaway-local';
const keep = process.argv.includes('--keep');

const dk = (args: string[], input?: string) => execFileSync('docker', args, { input, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
const psql = (sql: string) => dk(['exec', '-i', NAME, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], sql);

function startServer() {
  spawnSync('docker', ['rm', '-f', NAME]);
  dk(['run', '-d', '--name', NAME, '-e', `POSTGRES_PASSWORD=${PASSWORD}`, '-p', `127.0.0.1:${PORT}:5432`, IMAGE]);
  for (let i = 0; i < 60; i++) {
    const r = spawnSync('docker', ['exec', NAME, 'pg_isready', '-U', 'postgres', '-h', '127.0.0.1']);
    if (r.status === 0) { try { psql('select 1'); return; } catch { /* still starting */ } }
    spawnSync('sleep', ['1']);
  }
  throw new Error('postgres did not start');
}

const i32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, n); return b; };
/** DataRow bodies back into wire messages, and the byte offset where the first bench row starts. */
function messages(bodies: Uint8Array[], nonBench: number): { bytes: Uint8Array; benchOffset: number } {
  const parts = bodies.map((b) => u8([68], i32(b.length + 4), b));
  const benchOffset = parts.slice(0, nonBench).reduce((a, p) => a + p.length, 0);
  return { bytes: u8(...parts), benchOffset };
}

async function capture(conn: PgConn, sql: string, fmt: 0 | 1) {
  conn.write(u8(parse('', sql), bind('', '', [], [fmt]), describe('P', ''), execute('', 0), sync()));
  const c = await conn.collect(1, 60000);
  if (c.end !== 'ok') throw new Error('capture ' + c.end + ' ' + c.reason);
  const err = c.msgs.find((m) => m.type === 'E');
  if (err) throw new Error('server error in capture: ' + new TextDecoder().decode(err.body));
  const desc = c.msgs.find((m) => m.type === 'T')!;
  return { cols: decodeRowDescription(desc.body), bodies: c.msgs.filter((m) => m.type === 'D').map((m) => m.body) };
}

async function main() {
  startServer();
  try {
    const version = psql('select version()').trim();
    const digest = dk(['image', 'inspect', IMAGE, '--format', '{{index .RepoDigests 0}}']).trim();
    psql(`create schema fs09; create function fs09.r(i bigint, k int) returns bigint language sql immutable as $$ select ('x' || substr(md5(i::text || ':' || k::text), 1, 15))::bit(60)::bigint $$;`);
    const conn = await PgConn.connect({ host: '127.0.0.1', port: PORT, user: 'postgres', password: PASSWORD, database: 'postgres', params: { TimeZone: 'UTC', DateStyle: 'ISO, MDY' } });
    const settings = psql(`show TimeZone; show DateStyle; show extra_float_digits; show bytea_output; show client_encoding; show server_encoding`).trim().split('\n');
    const cells: Record<string, unknown> = {};
    for (const cell of CELLS) {
      const { sql, nonBench } = tableSql(cell.id, cell.types);
      psql(sql);
      const tn = tableName(cell.id);
      const names = cell.types.map((_, k) => `c${k}`);
      const select = `select ${names.join(', ')} from ${tn} order by i`;
      const t = await capture(conn, select, 0);
      const b = await capture(conn, select, 1);
      const rowsN = t.bodies.length;
      if (rowsN !== b.bodies.length || rowsN !== nonBench + BENCH_ROWS) throw new Error(`${cell.id}: row count ${rowsN}/${b.bodies.length}`);
      for (const c of [...t.cols, ...b.cols]) void c;
      const oids = t.cols.map((c) => c.oid);
      oids.forEach((o, k) => { if (!OIDS[cell.types[k]!].includes(o)) throw new Error(`${cell.id} column ${k}: oid ${o} is not valid for ${cell.types[k]}`); });
      const refs = names.map((n, k) => refExpr(cell.types[k]!, n)).join(', ');
      const expected = JSON.parse(psql(`select json_agg(json_build_array(${refs}) order by i) from ${tn}`).trim());
      const tm = messages(t.bodies, nonBench);
      const bm = messages(b.bodies, nonBench);
      cells[cell.id] = {
        types: cell.types, oids, formatCodes: { text: t.cols.map((c) => c.format), binary: b.cols.map((c) => c.format) }, rows: rowsN, nonBench,
        text: Buffer.from(tm.bytes).toString('base64'), binary: Buffer.from(bm.bytes).toString('base64'), textBenchOffset: tm.benchOffset, binaryBenchOffset: bm.benchOffset, expected,
      };
      console.log(cell.id, 'rows', rowsN, 'text bytes', tm.bytes.length, 'binary bytes', bm.bytes.length);
    }
    conn.close();
    const fixture = { meta: { server: version, image: IMAGE, digest, settings, capturedBy: 'scripts/capture.ts', benchRows: BENCH_ROWS }, cells };
    fs.mkdirSync(path.join(root, 'fixtures'), { recursive: true });
    const out = zlib.gzipSync(Buffer.from(JSON.stringify(fixture)), { level: 9 });
    fs.writeFileSync(path.join(root, 'fixtures/pg19.json.gz'), out);
    console.log('fixtures/pg19.json.gz', out.length, 'bytes;', version);
  } finally {
    if (!keep) spawnSync('docker', ['rm', '-f', NAME]);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
