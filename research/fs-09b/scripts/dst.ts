// Two different instants, one New York wall time: under time_zone 'America/New_York' the server sends the same
// bytes for both, in text and in binary, so no decoder can return both instants correctly.
import fs from 'node:fs';
import type { Rows } from '../wire/shared/result.ts';
import { fixedSession, root, SERVERS, text } from './lib/env.ts';

const out: Record<string, unknown> = {};
for (const s of SERVERS) {
  const c = await root(s);
  await fixedSession(c);
  await c.query('CREATE DATABASE IF NOT EXISTS fs09b');
  await c.query('CREATE OR REPLACE TABLE fs09b.dst (id INT PRIMARY KEY, c TIMESTAMP NULL)'.replace('CREATE OR REPLACE TABLE', s.family === 'mysql' ? 'CREATE TABLE IF NOT EXISTS' : 'CREATE OR REPLACE TABLE'));
  await c.query("REPLACE INTO fs09b.dst VALUES (1, '2024-11-03 05:30:00'), (2, '2024-11-03 06:30:00')");
  const epochs = (await c.rows('SELECT UNIX_TIMESTAMP(c) FROM fs09b.dst ORDER BY id')).map((r) => text(r[0]));
  await c.query("SET time_zone = 'America/New_York'");
  c.rawRows = true;
  const t = (await c.query('SELECT c FROM fs09b.dst ORDER BY id')) as Rows;
  const st = await c.prepare('SELECT c FROM fs09b.dst ORDER BY id');
  const b = (await st.execute([])) as Rows;
  const hex = (r: Rows) => r.rows.map((x) => (x[0] as Buffer).toString('hex'));
  out[s.id] = { epochs, textRows: hex(t), binaryRows: hex(b), textIdentical: hex(t)[0] === hex(t)[1], binaryIdentical: hex(b)[0] === hex(b)[1] };
  c.rawRows = false;
  await c.query('DROP TABLE fs09b.dst');
  await c.close();
}
fs.writeFileSync(new URL('../results/dst.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out));
process.exit(0);
