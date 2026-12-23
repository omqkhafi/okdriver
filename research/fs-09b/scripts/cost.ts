// Wire cost of one result set, text against binary: client bytes out and in, and the round trips the client waits for.
import fs from 'node:fs';
import { COM } from '../wire/shared/constants.ts';
import { encodeExecute, type Connection, type Statement } from '../wire/shared/connection.ts';
import { fixedSession, root, SERVERS } from './lib/env.ts';
import { CELLS } from './bench/capture.ts';
import { rng } from './lib/rng.ts';

const out: Record<string, unknown> = {};
const mixed = CELLS.find((c) => c.id === 'mixed')!;
async function measure(c: Connection, f: () => Promise<number>) {
  const o = c.bytesOut, i = c.bytesIn;
  const roundTrips = await f();
  return { roundTrips, bytesOut: c.bytesOut - o, bytesIn: c.bytesIn - i };
}
for (const s of SERVERS) {
  const c = await root(s);
  await fixedSession(c);
  await c.query('CREATE DATABASE IF NOT EXISTS fs09b');
  await c.query('USE fs09b');
  await c.query('DROP TABLE IF EXISTS w');
  await c.query(`CREATE TABLE w (id INT PRIMARY KEY, ${mixed.columns.map((x, i) => `c${i} ${x.ddl}`).join(', ')})`);
  const r = rng(77);
  for (let row = 0; row < 1000; row += 100) {
    const tuples = Array.from({ length: 100 }, (_, k) => `(${row + k}, ${mixed.columns.map((x) => x.gen(r)).join(', ')})`);
    await c.query(`INSERT INTO w VALUES ${tuples.join(', ')}`);
  }
  const rows: Record<string, unknown> = {};
  for (const n of [1, 10, 100, 1000]) {
    const sql = `SELECT ${mixed.columns.map((_, i) => `c${i}`).join(', ')} FROM w ORDER BY id LIMIT ${n}`;
    const text = await measure(c, async () => { await c.query(sql); return 1; });
    let st!: Statement;
    const cold = await measure(c, async () => { st = await c.prepare(sql); await st.execute([]); return 2; });
    const cached = await measure(c, async () => { await st.execute([]); return 1; });
    const close = await measure(c, async () => { await st.close(); await c.ping(); return 0; });
    // MariaDB only: PREPARE and EXECUTE of "the last prepared statement" (id 0xffffffff) in one write
    let pipelined: unknown = 'refused';
    const o = c.bytesOut, i = c.bytesIn;
    await c.sendMany([{ payload: Buffer.concat([Buffer.from([COM.STMT_PREPARE]), Buffer.from(sql)]), kind: 'prepare' }, { payload: encodeExecute(0xffffffff, []), kind: 'execute' }]);
    const p = (await c.receive())[0]!;
    const e = (await c.receive())[0]!;
    if (p.kind === 'prepare' && e.kind === 'rows' && e.rows.length === n) {
      pipelined = { roundTrips: 1, bytesOut: c.bytesOut - o, bytesIn: c.bytesIn - i };
      await c.send(Buffer.from([COM.STMT_CLOSE, p.id & 0xff, (p.id >> 8) & 0xff, (p.id >> 16) & 0xff, (p.id >> 24) & 0xff]), 'none');
    } else if (e.kind === 'err') pipelined = `refused: error ${e.errno}`;
    if (p.kind === 'prepare' && e.kind === 'err') await c.send(Buffer.from([COM.STMT_CLOSE, p.id & 0xff, (p.id >> 8) & 0xff, (p.id >> 16) & 0xff, (p.id >> 24) & 0xff]), 'none');
    rows[n] = { text, binaryCold: cold, binaryCached: cached, closeBytesOut: close.bytesOut - 5, pipelinedPrepareExecute: pipelined };
  }
  out[s.id] = rows;
  await c.query('DROP TABLE w');
  await c.close();
}
fs.writeFileSync(new URL('../results/cost.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out.my84));
console.log(JSON.stringify(out.ma114));
process.exit(0);
