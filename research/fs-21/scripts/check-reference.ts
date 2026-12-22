// The reference against values worked out by hand from the calendar, on both servers: bun scripts/check-reference.ts
import { writeFileSync } from 'node:fs';
import { setupSql, referenceSql } from './lib/corpus.ts';
import { ensurePostgres, admin, PG, type PgId } from './lib/env.ts';
import { type TypeName } from './lib/codec.ts';

const day = 86400000000n;
const js = (iso: string) => String((Date.parse(iso) - Date.parse('2000-01-01T00:00:00Z')) / 86400000);
const at = (iso: string, us: bigint) => String(BigInt(js(iso)) * day + us);
// [type, row id, expected]; Date.UTC is a second, separate calendar for the dates it can hold.
const CASES: [TypeName, number, string][] = [
  ['date', 0, '0'], ['date', 1, '-1'], ['date', 2, js('2024-02-29')], ['date', 7, js('-000043-03-15')],
  ['timestamp', 1, '-1'], ['timestamp', 8, '9223371331199999999'], ['timestamptz', 12, '9223371331199999999'],
  ['timestamptz', 2, at('2024-03-05', 3906000001n)],
  ['timetz', 7, '45296000001,20730'], ['interval', 13, '-10,-3,14706700000'],
];
const lines: string[] = [];
let failed = 0;
for (const pg of ['pg19', 'pg14'] as PgId[]) {
  await ensurePostgres(pg);
  await admin(pg, 'ALTER ROLE fs21 RESET ALL');
  await admin(pg, 'ALTER DATABASE fs21 RESET ALL');
  for (const sql of setupSql(PG[pg].major)) await admin(pg, sql);
  for (const [t, row, want] of CASES) {
    const got = (await admin(pg, referenceSql(t, PG[pg].major)))[row]![0];
    if (got !== want) failed++;
    lines.push(`${pg} ${t} row ${row}: ${got === want ? 'ok' : `FAIL want ${want}`} ${got}`);
  }
}
writeFileSync(new URL('../results/reference-check.txt', import.meta.url).pathname, lines.join('\n') + `\nfailed: ${failed}\n`);
console.log(lines.join('\n'), '\nfailed:', failed);
