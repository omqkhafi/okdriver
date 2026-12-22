// One 1000-row result per type from PostgreSQL 19.0, text and binary, under default settings. Writes work/capture.json.
import { writeFileSync, mkdirSync } from 'node:fs';
import { PgConn } from './lib/client.ts';
import { parse, bind, execute, sync, u8 } from './lib/wire.ts';
import { admin, adminOptions, ensurePostgres, USER, DB, WORK } from './lib/env.ts';

const GEN: Record<string, string> = {
  date: `date '2000-01-01' + ((g * 7919) % 20000)`,
  timestamp: `timestamp '2000-01-01' + g * interval '7 hours 13 minutes 11.000137 seconds'`,
  timestamptz: `timestamptz '2000-01-01 00:00:00+00' + g * interval '7 hours 13 minutes 11.000137 seconds'`,
  interval: `make_interval(months => g % 30, days => g % 40, secs => (g % 90000) + 0.25)`,
  timetz: `((time '00:00' + g * interval '83.000137 seconds')::text || '+03')::timetz`,
  bytea: `decode(md5(g::text) || md5((g + 1)::text), 'hex')`,
};
await ensurePostgres('pg19');
await admin('pg19', `ALTER ROLE ${USER} RESET ALL`);
await admin('pg19', `ALTER DATABASE ${DB} RESET ALL`);
const c = await PgConn.connect(adminOptions('pg19'));
const out: Record<string, { text: string[]; bin: string[] }> = {};
for (const [t, e] of Object.entries(GEN)) {
  const sql = `select ${e} from generate_series(1, 1000) g order by g`;
  c.write(u8(parse('', sql), bind('', '', [], [0]), execute(''), parse('', sql), bind('', '', [], [1]), execute(''), sync()));
  const r = await c.collect(1);
  const rows = r.msgs.filter((m) => m.type === 'D').map((m) => Buffer.from(m.body.subarray(6)));
  if (rows.length !== 2000) throw new Error(`${t}: ${rows.length} rows`);
  out[t] = { text: rows.slice(0, 1000).map((b) => b.toString('utf8')), bin: rows.slice(1000).map((b) => b.toString('base64')) };
}
c.close();
mkdirSync(WORK, { recursive: true });
writeFileSync(`${WORK}capture.json`, JSON.stringify(out));
