// The containers of the study: two PostgreSQL servers and one pooler at a time, all on the Docker network fs21.
// PgBouncer and Supavisor bring-up is adapted from research/fs-06/scripts/poolers.ts (no recording proxy here).
import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PgConn, type ConnOptions } from './client.ts';
import { simpleQuery } from './admin.ts';

export const WORK = new URL('../../work/', import.meta.url).pathname;
export const NET = 'fs21';
export const USER = 'fs21', PASSWORD = 'fs21pw', DB = 'fs21'; // throwaway, for containers that exist only during the run
export const PG = { pg19: { image: 'postgres:19.0', port: 55500, name: 'fs21-pg19', major: 19 }, pg14: { image: 'postgres:14', port: 55501, name: 'fs21-pg14', major: 14 } } as const;
export type PgId = keyof typeof PG;
export const TARGETS = ['pg19', 'pg14', 'pgbouncer', 'pgbouncer-ignore', 'supavisor'] as const;
export type TargetId = (typeof TARGETS)[number];
const POOLER_PORT = 55510, API_PORT = 4021, TENANT = 'fs21t';

export const sh = (cmd: string, allowFail = false): string => {
  const r = spawnSync('bash', ['-c', cmd], { encoding: 'utf8' });
  if (r.status !== 0 && !allowFail) throw new Error(`command failed (${r.status}): ${cmd}\n${r.stdout}\n${r.stderr}`);
  return (r.stdout ?? '') + (r.stderr ?? '');
};
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function waitFor(fn: () => Promise<boolean>, what: string, ms = 90000): Promise<void> {
  const end = Date.now() + ms; let last = '';
  while (Date.now() < end) { try { if (await fn()) return; } catch (e: any) { last = e.message; } await sleep(200); }
  throw new Error(`timeout waiting for ${what}: ${last}`);
}

export const adminOptions = (pg: PgId): ConnOptions => ({ host: '127.0.0.1', port: PG[pg].port, user: USER, password: PASSWORD, database: DB });
export async function admin(pg: PgId, sql: string): Promise<(string | null)[][]> {
  const r = await simpleQuery(adminOptions(pg), sql);
  if (r.error) throw new Error(`admin ${pg}: ${r.error} :: ${sql.slice(0, 120)}`);
  return r.rows;
}

export async function ensurePostgres(pg: PgId): Promise<void> {
  const s = PG[pg];
  sh(`docker network create ${NET}`, true);
  if (!sh(`docker ps -q -f name=^${s.name}$`, true).trim()) {
    sh(`docker rm -f ${s.name}`, true);
    sh(`docker run -d --name ${s.name} --network ${NET} -p 127.0.0.1:${s.port}:5432 -e POSTGRES_USER=${USER} -e POSTGRES_PASSWORD=${PASSWORD} -e POSTGRES_DB=${DB} ${s.image} -c max_connections=200`);
  }
  await waitFor(async () => (await admin(pg, 'select 1')).length === 1, pg);
}

export interface Pooler { options: ConnOptions; /** Drops every pool the pooler holds, so the next client sees a fresh one. */ fresh(): Promise<void>; down(): void }

const probe = async (o: ConnOptions) => (await simpleQuery({ ...o, connectTimeoutMs: 5000 }, 'select 1')).rows.length === 1;

async function pgbouncer(ignore: boolean): Promise<Pooler> {
  const dir = `${WORK}conf/pgbouncer${ignore ? '-ignore' : ''}/`; mkdirSync(dir, { recursive: true });
  const secret = (await admin('pg19', `select rolpassword from pg_authid where rolname = '${USER}'`))[0]![0];
  writeFileSync(dir + 'userlist.txt', `"${USER}" "${secret}"\n`);
  writeFileSync(dir + 'pgbouncer.ini', `[databases]
${DB} = host=${PG.pg19.name} port=5432 dbname=${DB} pool_size=1

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = 6432
auth_type = scram-sha-256
auth_file = /etc/pgbouncer/userlist.txt
pool_mode = transaction
default_pool_size = 1
max_client_conn = 100
server_tls_sslmode = disable
logfile = /dev/stdout
unix_socket_dir =
${ignore ? 'ignore_startup_parameters = extra_float_digits,options,bytea_output,datestyle,intervalstyle,timezone\ntrack_extra_parameters =\n' : ''}`);
  sh(`chmod 755 ${dir}; chmod 644 ${dir}*`);
  sh(`docker rm -f fs21-pooler`, true);
  sh(`docker run -d --name fs21-pooler --network ${NET} -u 65534:65534 -p 127.0.0.1:${POOLER_PORT}:6432 -v ${dir}:/etc/pgbouncer fs21/pgbouncer:1.26.1 /etc/pgbouncer/pgbouncer.ini`);
  const options = { host: '127.0.0.1', port: POOLER_PORT, user: USER, password: PASSWORD, database: DB };
  const up = () => waitFor(() => probe(options), 'pgbouncer');
  await up();
  return { options, fresh: async () => { sh(`docker restart -t 0 fs21-pooler`); await up(); }, down: () => { sh(`docker rm -f fs21-pooler`, true); } };
}

async function supavisor(): Promise<Pooler> {
  const jwt = () => {
    const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const h = b({ alg: 'HS256', typ: 'JWT' }), p = b({ iss: 'supabase', role: 'anon', iat: now, exp: now + 3600 });
    return `${h}.${p}.${createHmac('sha256', 'dev').update(`${h}.${p}`).digest('base64url')}`;
  };
  const api = (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${API_PORT}${path}`, { ...init, headers: { authorization: `Bearer ${jwt()}`, 'content-type': 'application/json' } });
  sh(`docker rm -f fs21-pooler fs21-meta`, true);
  sh(`docker run -d --name fs21-meta --network ${NET} -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=postgres postgres:19.0`);
  await waitFor(async () => sh(`docker exec fs21-meta pg_isready -U postgres -h 127.0.0.1`, true).includes('accepting connections') && sh(`docker exec fs21-meta psql -U postgres -tAc "create schema if not exists _supavisor"`, true).includes('CREATE'), 'supavisor metadata database');
  const env: Record<string, string> = {
    RLIMIT_NOFILE: '', PORT: '4000', PROXY_PORT_TRANSACTION: '6432', PROXY_PORT_SESSION: '5452',
    DATABASE_URL: 'ecto://postgres:postgres@fs21-meta:5432/postgres', CLUSTER_POSTGRES: 'true',
    SECRET_KEY_BASE: '12345678901234567890121234567890123456789012345678903212345678901234567890123456789032123456789012345678901234567890323456789032',
    VAULT_ENC_KEY: '12345678901234567890123456789032', API_JWT_SECRET: 'dev', METRICS_JWT_SECRET: 'dev', REGION: 'local', ERL_AFLAGS: '-proto_dist inet_tcp',
  };
  sh(`docker run -d --name fs21-pooler --network ${NET} -p 127.0.0.1:${POOLER_PORT}:6432 -p 127.0.0.1:${API_PORT}:4000 ${Object.entries(env).map(([k, v]) => `-e ${k}=${JSON.stringify(v)}`).join(' ')} supabase/supavisor:2.10.1 sh -c "/app/bin/migrate && /app/bin/server"`);
  await waitFor(async () => (await api('/api/health')).ok, 'supavisor API');
  const r = await api(`/api/tenants/${TENANT}`, { method: 'PUT', body: JSON.stringify({ tenant: {
    db_host: PG.pg19.name, db_port: 5432, db_database: DB, ip_version: 'auto', enforce_ssl: false, require_user: false,
    auth_query: 'SELECT rolname, rolpassword FROM pg_authid WHERE rolname=$1;', default_pool_size: 1,
    users: [{ db_user: USER, db_password: PASSWORD, pool_size: 1, mode_type: 'transaction', is_manager: true }] } }) });
  if (r.status >= 300) throw new Error(`tenant creation failed: ${r.status} ${(await r.text()).slice(0, 300)}`);
  const options = { host: '127.0.0.1', port: POOLER_PORT, user: `${USER}.${TENANT}`, password: PASSWORD, database: DB };
  await waitFor(() => probe(options), 'supavisor');
  return {
    options,
    fresh: async () => {
      const t = await api(`/api/tenants/${TENANT}/terminate`);
      if (t.status >= 300) throw new Error(`tenant terminate: ${t.status}`);
      await sleep(150);
    },
    down: () => { sh(`docker rm -f fs21-pooler fs21-meta`, true); },
  };
}

export async function bringUp(t: TargetId): Promise<{ pg: PgId; pooler: Pooler | null }> {
  const pg: PgId = t === 'pg14' ? 'pg14' : 'pg19';
  await ensurePostgres(pg);
  const pooler = t === 'pgbouncer' ? await pgbouncer(false) : t === 'pgbouncer-ignore' ? await pgbouncer(true) : t === 'supavisor' ? await supavisor() : null;
  return { pg, pooler };
}
export { PgConn };
