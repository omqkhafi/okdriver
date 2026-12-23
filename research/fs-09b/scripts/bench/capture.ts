// The timing input: 128 generated rows of four columns per cell, as the row packets the server sent in text and in
// binary, plus the values the server holds (by SQL) for the gate. One capture per engine family.
import fs from 'node:fs';
import zlib from 'node:zlib';
import type { Rows } from '../../wire/shared/result.ts';
import { fixedSession, root, SERVERS, text, utf8Ids, type Server } from '../lib/env.ts';
import { refExpr, type RefKind } from '../lib/corpus.ts';
import { canonRef } from '../lib/canon.ts';
import { rng, randInt } from '../lib/rng.ts';

export interface CellDef { id: string; columns: { ddl: string; ref: RefKind; gen: (r: () => number) => string }[] }
const R = 128;
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const big = (r: () => number) => BigInt(randInt(r, 0, 0xffffffff)) * 4294967296n + BigInt(randInt(r, 0, 0xffffffff));
const int = (lo: number, hi: number) => (r: () => number) => String(randInt(r, lo, hi));
const date = (r: () => number) => `${randInt(r, 1971, 2036)}-${pad(randInt(r, 1, 12))}-${pad(randInt(r, 1, 28))}`;
const hms = (r: () => number) => `${pad(randInt(r, 0, 23))}:${pad(randInt(r, 0, 59))}:${pad(randInt(r, 0, 59))}`;
const q = (s: string) => `'${s}'`;
const words = ['alpha', 'beta', 'gamma', 'delta', 'ünï', 'مرحبا', 'x', 'a longer piece of text here'];
const col = (ddl: string, ref: RefKind, gen: (r: () => number) => string) => ({ ddl, ref, gen });
const four = (id: string, c: CellDef['columns'][number]): CellDef => ({ id, columns: [c, c, c, c] });

const tinyint = col('TINYINT', 'text', int(-128, 127)), intc = col('INT', 'text', int(-2147483648, 2147483647));
const bigint = col('BIGINT', 'text', (r) => String(big(r) - 2n ** 63n));
const safe = col('BIGINT', 'text', (r) => String(randInt(r, -2000000000, 2000000000) * randInt(r, 1, 1000000)));
const double = col('DOUBLE', 'float', (r) => String((r() - 0.5) * 10 ** randInt(r, -5, 12)));
const float = col('FLOAT', 'float', (r) => String(Math.fround((r() - 0.5) * 10 ** randInt(r, -3, 8))));
const decimal = col('DECIMAL(20,6)', 'text', (r) => `${randInt(r, -1000000, 1000000)}.${pad(randInt(r, 0, 999999), 6)}`);
const year = col('YEAR', 'year', int(1901, 2155));
const d = col('DATE', 'date', (r) => q(date(r)));
const dt6 = col('DATETIME(6)', 'datetime', (r) => q(`${date(r)} ${hms(r)}.${pad(randInt(r, 0, 999999), 6)}`));
const dt0 = col('DATETIME', 'datetime', (r) => q(`${date(r)} ${hms(r)}`));
const ts6 = col('TIMESTAMP(6) NULL', 'timestamp', (r) => q(`${date(r)} ${hms(r)}.${pad(randInt(r, 0, 999999), 6)}`));
const time6 = col('TIME(6)', 'time', (r) => q(`${r() < 0.5 ? '-' : ''}${pad(randInt(r, 0, 837))}:${pad(randInt(r, 0, 59))}:${pad(randInt(r, 0, 59))}.${pad(randInt(r, 0, 999999), 6)}`));
const varchar = col('VARCHAR(40) CHARACTER SET utf8mb4', 'str', (r) => q(words[randInt(r, 0, words.length - 1)]!));

export const CELLS: CellDef[] = [
  four('tinyint', tinyint),
  four('smallint', col('SMALLINT', 'text', int(-32768, 32767))),
  four('mediumint', col('MEDIUMINT', 'text', int(-8388608, 8388607))),
  four('int', intc),
  four('int_u', col('INT UNSIGNED', 'text', int(0, 4294967295))),
  four('bigint', bigint),
  four('bigint_u', col('BIGINT UNSIGNED', 'text', (r) => String(big(r)))),
  four('bigint_num', safe),
  four('float', float),
  four('double', double),
  four('decimal', decimal),
  four('year', year),
  four('date', d),
  four('datetime0', dt0),
  four('datetime6', dt6),
  four('timestamp6', ts6),
  four('time6', time6),
  four('varchar', varchar),
  { id: 'mixed', columns: [intc, bigint, varchar, decimal, double, dt6, d, tinyint] },
];

export interface Captured { columns: { name: string; type: number; flags: number; charset: number; decimals: number }[]; text: string; binary: string; reference: string[][] }
export interface Fixture { server: string; version: string; utf8Ids: number[]; rows: number; cells: Record<string, Captured> }

const packets = (rows: Buffer[]) => Buffer.concat(rows.flatMap((p, i) => { const h = Buffer.alloc(4); h.writeUIntLE(p.length, 0, 3); h[3] = (i + 1) & 0xff; return [h, p]; })).toString('base64');

async function capture(s: Server): Promise<Fixture> {
  const c = await root(s);
  await fixedSession(c);
  await c.query('CREATE DATABASE IF NOT EXISTS fs09b');
  await c.query('USE fs09b');
  const cells: Record<string, Captured> = {};
  for (const [n, cell] of CELLS.entries()) {
    const r = rng(1000 + n);
    await c.query('DROP TABLE IF EXISTS b');
    await c.query(`CREATE TABLE b (id INT PRIMARY KEY, ${cell.columns.map((x, i) => `c${i} ${x.ddl}`).join(', ')})`);
    const literals: string[][] = [];
    for (let row = 0; row < R; row++) {
      const vals = cell.columns.map((x) => x.gen(r));
      literals.push(vals);
      await c.query(`INSERT INTO b VALUES (${row}, ${vals.join(', ')})`);
    }
    const names = cell.columns.map((_, i) => `c${i}`).join(', ');
    const sql = `SELECT ${names} FROM b ORDER BY id`;
    const refRows = await c.rows(`SELECT ${cell.columns.map((x, i) => refExpr(x.ref).replace(/\bc\b/g, `c${i}`)).join(', ')} FROM b ORDER BY id`);
    const reference = refRows.map((rr, row) => rr.map((v, i) => {
      const x = cell.columns[i]!;
      if (x.ref === 'float') return canonRef('float', String(x.ddl === 'FLOAT' ? Math.fround(Number(literals[row]![i])) : Number(literals[row]![i])));
      return canonRef(x.ref, text(v));
    }));
    c.rawRows = true;
    const t = (await c.query(sql)) as Rows;
    const st = await c.prepare(sql);
    const b = (await st.execute([])) as Rows;
    c.rawRows = false;
    await st.close();
    cells[cell.id] = {
      columns: t.columns.map((k) => ({ name: k.name, type: k.type, flags: k.flags, charset: k.charset, decimals: k.decimals })),
      text: packets(t.rows.map((x) => x[0] as Buffer)), binary: packets(b.rows.map((x) => x[0] as Buffer)), reference,
    };
  }
  const version = text((await c.rows('SELECT @@version'))[0]![0])!;
  const ids = [...(await utf8Ids(c, s.family))];
  await c.close();
  return { server: s.id, version, utf8Ids: ids, rows: R, cells };
}

if (import.meta.main) {
  for (const id of ['my84', 'ma114']) {
    const fx = await capture(SERVERS.find((s) => s.id === id)!);
    fs.writeFileSync(new URL(`../../fixtures/${id}.json.gz`, import.meta.url), zlib.gzipSync(JSON.stringify(fx), { level: 9 }));
  }
  process.exit(0);
}
