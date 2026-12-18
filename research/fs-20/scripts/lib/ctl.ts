// Control connection straight to PostgreSQL (never through a pooler): seeding, oracles, backend memory and statement counts.
import { simpleQuery, asObjects } from './admin.ts';
import { PG_PORT, PG_USER, PG_PASSWORD, PG_DB, PGC, sh } from '../poolers.ts';

const opts = { host: '127.0.0.1', port: PG_PORT, user: PG_USER, password: PG_PASSWORD, database: PG_DB };
export const ctl = async (sql: string) => { const r = await simpleQuery(opts, sql); if (r.error) throw new Error(`${sql.slice(0, 80)}: ${r.error}`); return r; };
export const ctlObjects = async (sql: string) => asObjects(await ctl(sql));

export const SEED_SCHEMA = `
CREATE TABLE IF NOT EXISTS kv (id int PRIMARY KEY, v text);
CREATE SCHEMA IF NOT EXISTS sp_a; CREATE SCHEMA IF NOT EXISTS sp_b;
CREATE TABLE IF NOT EXISTS sp_a.items (id int PRIMARY KEY, v text); CREATE TABLE IF NOT EXISTS sp_b.items (id int PRIMARY KEY, v text);
CREATE TABLE IF NOT EXISTS adv_gt (v text);
TRUNCATE sp_a.items, sp_b.items, adv_gt;
INSERT INTO sp_a.items SELECT g, 'a-' || g FROM generate_series(1, 200) g;
INSERT INTO sp_b.items SELECT g, 'b-' || g FROM generate_series(1, 200) g;
INSERT INTO adv_gt SELECT NULL FROM generate_series(1, 5); INSERT INTO adv_gt SELECT 'x' || g FROM generate_series(1, 10) g;`;
export const seedKv = (clients: number, dPer: number) => ctl(`TRUNCATE kv;
INSERT INTO kv SELECT g, 'v-' || g FROM generate_series(1, 400) g;
INSERT INTO kv SELECT 10000 + c * 1000 + j, 'v-' || (10000 + c * 1000 + j) FROM generate_series(0, ${clients - 1}) c, generate_series(0, ${dPer - 1}) j;`);

export const killPoolerBackends = () => ctl(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${PG_DB}' AND pid <> pg_backend_pid()`);

/** VmRSS in kB of backend processes, read from the PostgreSQL container's /proc. */
export function rssKb(pids: number[]): Record<number, number> {
  if (!pids.length) return {};
  const out = sh(`docker exec ${PGC} sh -c 'for p in ${pids.join(' ')}; do echo "$p $(grep VmRSS /proc/$p/status 2>/dev/null | tr -s " " | cut -d" " -f2)"; done'`, { allowFail: true });
  const r: Record<number, number> = {};
  for (const l of out.trim().split('\n')) { const [p, k] = l.trim().split(' '); if (p && k) r[Number(p)] = Number(k); }
  return r;
}
