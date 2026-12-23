// PostgreSQL 19.0 and one pooler at a time on the Docker network p2t13. Bring-up adapted from research/fs-21/scripts/lib/env.ts;
// the wire client is FS-21's, imported unchanged.
import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PgConn, type ConnOptions } from '../../fs-21/scripts/lib/client.ts';
import { simpleQuery } from '../../fs-21/scripts/lib/admin.ts';

export const WORK = new URL('../work/', import.meta.url).pathname;
const NET = 'p2t13', USER = 'p2t13', PASSWORD = 'p2t13pw', DB = 'p2t13'; // throwaway, for containers that exist only during the run
const PG_PORT = 55600, POOLER_PORT = 55610, API_PORT = 4031, TENANT = 'p2t13t';
export const TARGETS = ['direct', 'pgbouncer', 'pgbouncer-ignore', 'supavisor'] as const;
export type TargetId = (typeof TARGETS)[number];

export const sh = (cmd: string, allowFail = false): string => {
  const r = spawnSync('bash', ['-c', cmd], { encoding: 'utf8' });
  if (r.status !== 0 && !allowFail) throw new Error(`command failed (${r.status}): ${cmd}\n${r.stdout}\n${r.stderr}`);
  return (r.stdout ?? '') + (r.stderr ?? '');
};
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn: () => Promise<boolean>, what: string, ms = 90000): Promise<void> {
  const end = Date.now() + ms; let last = '';
  while (Date.now() < end) { try { if (await fn()) return; } catch (e: any) { last = e.message; } await sleep(200); }
  throw new Error(`timeout waiting for ${what}: ${last}`);
}
const direct: ConnOptions = { host: '127.0.0.1', port: PG_PORT, user: USER, password: PASSWORD, database: DB };
export async function admin(sql: string): Promise<(string | null)[][]> {
  const r = await simpleQuery(direct, sql);
  if (r.error) throw new Error(`admin: ${r.error} :: ${sql}`);
  return r.rows;
}
/** Ends every backend of the study database, so a pooler has to open a new server connection. */
export async function killBackends(): Promise<void> {
  await admin(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${DB}' and pid <> pg_backend_pid()`);
  await sleep(300);
}
export async function ensurePostgres(): Promise<void> {
  sh(`docker network create ${NET}`, true);
  sh(`docker rm -f p2t13-pg`, true);
  sh(`docker run -d --name p2t13-pg --network ${NET} -p 127.0.0.1:${PG_PORT}:5432 -e POSTGRES_USER=${USER} -e POSTGRES_PASSWORD=${PASSWORD} -e POSTGRES_DB=${DB} postgres:19.0`);
  await waitFor(async () => (await admin('select 1')).length === 1, 'postgres');
}

export interface Target { options: ConnOptions; /** Drops the pooler's server connections before a scenario. */ fresh(): Promise<void>; down(): void }
const probe = async (o: ConnOptions) => (await simpleQuery({ ...o, connectTimeoutMs: 5000 }, 'select 1')).rows.length === 1;

async function pgbouncer(id: TargetId): Promise<Target> {
  const dir = `${WORK}conf/${id}/`; mkdirSync(dir, { recursive: true });
  const secret = (await admin(`select rolpassword from pg_authid where rolname = '${USER}'`))[0]![0];
  writeFileSync(dir + 'userlist.txt', `"${USER}" "${secret}"\n`);
  const extra = id === 'pgbouncer-ignore' ? 'ignore_startup_parameters = search_path\n' : '';
  writeFileSync(dir + 'pgbouncer.ini', `[databases]
${DB} = host=p2t13-pg port=5432 dbname=${DB}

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
${extra}`);
  sh(`chmod 755 ${dir}; chmod 644 ${dir}*`);
  sh(`docker rm -f p2t13-pooler`, true);
  sh(`docker run -d --name p2t13-pooler --network ${NET} -u 65534:65534 -p 127.0.0.1:${POOLER_PORT}:6432 -v ${dir}:/etc/pgbouncer fs21/pgbouncer:1.26.1 /etc/pgbouncer/pgbouncer.ini`);
  const options = { ...direct, port: POOLER_PORT };
  const up = () => waitFor(() => probe(options), id);
  await up();
  return { options, fresh: async () => { sh(`docker restart -t 0 p2t13-pooler`); await up(); }, down: () => { sh(`docker rm -f p2t13-pooler`, true); } };
}

async function supavisor(): Promise<Target> {
  const jwt = () => {
    const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const h = b({ alg: 'HS256', typ: 'JWT' }), p = b({ iss: 'supabase', role: 'anon', iat: now, exp: now + 3600 });
    return `${h}.${p}.${createHmac('sha256', 'dev').update(`${h}.${p}`).digest('base64url')}`;
  };
  const api = (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${API_PORT}${path}`, { ...init, headers: { authorization: `Bearer ${jwt()}`, 'content-type': 'application/json' } });
  sh(`docker rm -f p2t13-pooler p2t13-meta`, true);
  sh(`docker run -d --name p2t13-meta --network ${NET} -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=postgres postgres:19.0`);
  await waitFor(async () => sh(`docker exec p2t13-meta pg_isready -U postgres -h 127.0.0.1`, true).includes('accepting connections') && sh(`docker exec p2t13-meta psql -U postgres -tAc "create schema if not exists _supavisor"`, true).includes('CREATE'), 'supavisor metadata database');
  const env: Record<string, string> = {
    RLIMIT_NOFILE: '', PORT: '4000', PROXY_PORT_TRANSACTION: '6432', PROXY_PORT_SESSION: '5452',
    DATABASE_URL: 'ecto://postgres:postgres@p2t13-meta:5432/postgres', CLUSTER_POSTGRES: 'true',
    SECRET_KEY_BASE: '12345678901234567890121234567890123456789012345678903212345678901234567890123456789032123456789012345678901234567890323456789032',
    VAULT_ENC_KEY: '12345678901234567890123456789032', API_JWT_SECRET: 'dev', METRICS_JWT_SECRET: 'dev', REGION: 'local', ERL_AFLAGS: '-proto_dist inet_tcp',
  };
  sh(`docker run -d --name p2t13-pooler --network ${NET} -p 127.0.0.1:${POOLER_PORT}:6432 -p 127.0.0.1:${API_PORT}:4000 ${Object.entries(env).map(([k, v]) => `-e ${k}=${JSON.stringify(v)}`).join(' ')} supabase/supavisor:2.10.1 sh -c "/app/bin/migrate && /app/bin/server"`);
  await waitFor(async () => (await api('/api/health')).ok, 'supavisor API');
  const r = await api(`/api/tenants/${TENANT}`, { method: 'PUT', body: JSON.stringify({ tenant: {
    db_host: 'p2t13-pg', db_port: 5432, db_database: DB, ip_version: 'auto', enforce_ssl: false, require_user: false,
    auth_query: 'SELECT rolname, rolpassword FROM pg_authid WHERE rolname=$1;', default_pool_size: 1,
    users: [{ db_user: USER, db_password: PASSWORD, pool_size: 1, mode_type: 'transaction', is_manager: true }] } }) });
  if (r.status >= 300) throw new Error(`tenant creation failed: ${r.status} ${(await r.text()).slice(0, 300)}`);
  const options = { ...direct, port: POOLER_PORT, user: `${USER}.${TENANT}` };
  await waitFor(() => probe(options), 'supavisor');
  return {
    options,
    fresh: async () => {
      const t = await api(`/api/tenants/${TENANT}/terminate`);
      if (t.status >= 300) throw new Error(`tenant terminate: ${t.status}`);
      await sleep(300);
    },
    down: () => { sh(`docker rm -f p2t13-pooler p2t13-meta`, true); },
  };
}

export async function bringUp(t: TargetId): Promise<Target> {
  if (t === 'direct') return { options: direct, fresh: async () => {}, down: () => {} };
  return t === 'supavisor' ? supavisor() : pgbouncer(t);
}
export { PgConn };
