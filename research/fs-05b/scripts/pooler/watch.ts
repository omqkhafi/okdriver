// Samples PgBouncer's admin console every 250 ms while a plan runs (SHOW POOLS, SHOW STATS) and appends one line per sample to work/pooler-watch.jsonl.
// Own process, own core (1), so it adds nothing to the load generator's CPU. bun scripts/pooler/watch.ts
import { appendFileSync } from 'node:fs';
import { PgConn } from '../real/lib/client.ts';
import { decodeDataRow, decodeRowDescription, query } from '../real/lib/wire.ts';

const FILE = new URL('../../work/pooler-watch.jsonl', import.meta.url).pathname;
const c = await PgConn.connect({ host: '127.0.0.1', port: 55432, user: 'fs05', password: 'fs05pw', database: 'pgbouncer', tls: false });
const show = async (what: string) => {
  c.write(query(`SHOW ${what}`));
  const r = await c.collect(1, 5000);
  let cols: string[] = []; const rows: Record<string, string | null>[] = [];
  for (const m of r.msgs) { if (m.type === 'T') cols = decodeRowDescription(m.body).map((x) => x.name); else if (m.type === 'D') { const v = decodeDataRow(m.body); rows.push(Object.fromEntries(cols.map((k, i) => [k, v[i] ?? null]))); } }
  return rows;
};
for (;;) {
  const t = Date.now();
  try {
    const pools = (await show('POOLS')).filter((p) => p.database === 'fs05');
    const stats = (await show('STATS')).filter((p) => p.database === 'fs05');
    const p = pools[0] ?? {}; const s = stats[0] ?? {};
    appendFileSync(FILE, JSON.stringify({ t, cl_active: +(p.cl_active ?? 0), cl_waiting: +(p.cl_waiting ?? 0), sv_active: +(p.sv_active ?? 0), sv_idle: +(p.sv_idle ?? 0), sv_used: +(p.sv_used ?? 0), sv_login: +(p.sv_login ?? 0), maxwait: +(p.maxwait ?? 0), maxwait_us: +(p.maxwait_us ?? 0), xact: +(s.total_xact_count ?? 0), query: +(s.total_query_count ?? 0) }) + '\n');
  } catch (e: any) { appendFileSync(FILE, JSON.stringify({ t, error: String(e?.message ?? e) }) + '\n'); }
  await new Promise((r) => setTimeout(r, Math.max(0, 250 - (Date.now() - t))));
}
