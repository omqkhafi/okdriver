// Brings one target up: PostgreSQL direct, or a pooler in front of PostgreSQL 19.0.
//   direct:  harness -> client-side proxy -> PostgreSQL
//   pooled:  harness -> client-side proxy -> pooler -> server-side proxy -> PostgreSQL 19.0
// The cancel delay of the study sits on the hop where the race is: the client-side proxy when direct, the server-side
// proxy (pooler to PostgreSQL) when pooled. The pooler settings are adapted from research/fs-06/scripts/poolers.ts.
import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PgConn, type ConnOptions } from './lib/client.ts';
import { simpleQuery } from './lib/admin.ts';
import { DelayProxy } from './lib/proxy.ts';
import { WORK } from './lib/paths.ts';

export const IMAGES = {
  pg14: 'postgres@sha256:c0e9c0e9bac7e4c1834b698217a03ee5c708de30d313c84a506972de0e24b059', // 14.25
  pg19: 'postgres@sha256:bb6e70add742cd868fb62cb3b2f67d1dd2bdd2b65a521e778420748753687c60', // 19.0, the FS-06 digest
  pgbouncer: 'fs19/pgbouncer:1.26.1',
  supavisor: 'supabase/supavisor:2.10.1',
  pgdog: 'ghcr.io/pgdogdev/pgdog:v0.1.66',
  odyssey: 'ghcr.io/yandex/odyssey:1.5.2',
};
export const TARGETS = ['direct-pg14', 'direct-pg19', 'pgbouncer', 'supavisor', 'pgdog', 'odyssey'] as const;
export type TargetId = (typeof TARGETS)[number];
export const isDirect = (id: TargetId) => id.startsWith('direct-');

const NET = 'fs19', USER = 'fs19', PASSWORD = 'fs19pw', DB = 'fs19', TENANT = 'fs19t';
const PG_PORT = { pg14: 55514, pg19: 55519 };
const CLIENT_PORT = 55601, SERVER_PORT = 55602, POOLER_PORT = 55610, ADMIN_HOST = 'host.docker.internal';
const POOLER = 'fs19-pooler', META = 'fs19-supa-meta';
export const POOL_SIZE = 1;

export const sh = (cmd: string, allowFail = false): string => {
  const r = spawnSync('bash', ['-c', cmd], { encoding: 'utf8' });
  if (r.status !== 0 && !allowFail) throw new Error(`command failed (${r.status}): ${cmd}\n${r.stdout}\n${r.stderr}`);
  return (r.stdout ?? '') + (r.stderr ?? '');
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn: () => Promise<boolean>, what: string, ms = 90000): Promise<void> {
  const end = Date.now() + ms; let last = '';
  while (Date.now() < end) { try { if (await fn()) return; } catch (e: any) { last = e.message; } await sleep(500); }
  throw new Error(`timeout waiting for ${what}: ${last}`);
}

const direct = (v: 'pg14' | 'pg19'): ConnOptions => ({ host: '127.0.0.1', port: PG_PORT[v], user: USER, password: PASSWORD, database: DB });

export async function ensurePostgres(v: 'pg14' | 'pg19'): Promise<string> {
  const name = `fs19-${v}`;
  sh(`docker network create ${NET}`, true);
  if (!sh(`docker ps -q -f name=^${name}$`, true).trim()) {
    sh(`docker rm -f ${name}`, true);
    sh(`docker run -d --name ${name} --network ${NET} -p 127.0.0.1:${PG_PORT[v]}:5432 -e POSTGRES_USER=${USER} -e POSTGRES_PASSWORD=${PASSWORD} -e POSTGRES_DB=${DB} ${IMAGES[v]} -c max_connections=200`);
  }
  await waitFor(async () => (await simpleQuery(direct(v), 'select 1')).rows.length === 1, name);
  await simpleQuery(direct(v), 'create table if not exists fs19_t(tag text)');
  await simpleQuery(direct(v), 'truncate fs19_t');
  return (await simpleQuery(direct(v), 'show server_version')).rows[0]![0]!;
}

export interface Up {
  id: TargetId;
  conn: ConnOptions;
  /** The proxy that applies the cancel delay and records cancel connections. */
  cancelHop: DelayProxy;
  /** The proxy on the harness's own link (RTT for the cost cell). */
  clientHop: DelayProxy;
  pg: 'pg14' | 'pg19';
  serverVersion: string;
  /** Rows of the check table, read straight from PostgreSQL. */
  count(tags: string): Promise<number>;
  down(): Promise<void>;
}

export async function bringUp(id: TargetId): Promise<Up> {
  const pg = id === 'direct-pg14' ? 'pg14' : 'pg19';
  const serverVersion = await ensurePostgres(pg);
  sh(`docker rm -f ${POOLER} ${META}`, true);
  await simpleQuery(direct(pg), `select pg_terminate_backend(pid) from pg_stat_activity where pid <> pg_backend_pid() and datname='${DB}'`);
  const count = async (like: string) => Number((await simpleQuery(direct(pg), `select count(*) from fs19_t where tag like '${like}'`)).rows[0]![0]);
  if (isDirect(id)) {
    const p = new DelayProxy(CLIENT_PORT, PG_PORT[pg]);
    await p.start();
    return { id, conn: { ...direct(pg), port: CLIENT_PORT }, cancelHop: p, clientHop: p, pg, serverVersion, count, down: () => p.stop() };
  }
  const sproxy = new DelayProxy(SERVER_PORT, PG_PORT[pg], '0.0.0.0');
  const cproxy = new DelayProxy(CLIENT_PORT, POOLER_PORT);
  await sproxy.start(); await cproxy.start();
  const dir = `${WORK}conf/${id}/`; mkdirSync(dir, { recursive: true }); sh(`chmod 755 ${WORK} ${WORK}conf ${dir}`, true);
  let user = USER;
  const run = (image: string, extra = '', args = '') => sh(`docker run -d --name ${POOLER} --network ${NET} --add-host ${ADMIN_HOST}:host-gateway -p 127.0.0.1:${POOLER_PORT}:6432 ${extra} ${image} ${args}`);
  if (id === 'pgbouncer') {
    const secret = sh(`docker exec fs19-${pg} psql -U ${USER} -d ${DB} -tAc "select rolpassword from pg_authid where rolname='${USER}'"`).trim();
    writeFileSync(dir + 'pgbouncer.ini', `[databases]
${DB} = host=${ADMIN_HOST} port=${SERVER_PORT} dbname=${DB} pool_size=${POOL_SIZE}

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = 6432
auth_type = scram-sha-256
auth_file = /etc/pgbouncer/userlist.txt
pool_mode = transaction
default_pool_size = ${POOL_SIZE}
max_client_conn = 200
server_tls_sslmode = disable
logfile = /dev/stdout
unix_socket_dir =
`);
    writeFileSync(dir + 'userlist.txt', `"${USER}" "${secret}"\n`);
    run(IMAGES.pgbouncer, `-u 65534:65534 -v ${dir}:/etc/pgbouncer`, '/etc/pgbouncer/pgbouncer.ini');
  } else if (id === 'pgdog') {
    writeFileSync(dir + 'pgdog.toml', `[general]
host = "0.0.0.0"
port = 6432
pooler_mode = "transaction"
default_pool_size = ${POOL_SIZE}
min_pool_size = 1

[[databases]]
name = "${DB}"
host = "${ADMIN_HOST}"
port = ${SERVER_PORT}
`);
    writeFileSync(dir + 'users.toml', `[[users]]\nname = "${USER}"\ndatabase = "${DB}"\npassword = "${PASSWORD}"\npool_size = ${POOL_SIZE}\n`);
    run(IMAGES.pgdog, `-v ${dir}:/pgdog`);
  } else if (id === 'odyssey') {
    writeFileSync(dir + 'odyssey.conf', `unix_socket_dir "/tmp"
unix_socket_mode "0644"
log_format "%p %t %l [%i %s] (%c) %m\\n"
log_to_stdout yes
daemonize no
locks_dir "/tmp/odyssey"
listen {
  host "*"
  port 6432
}
storage "postgres_server" {
  type "remote"
  host "${ADMIN_HOST}"
  port ${SERVER_PORT}
  tls "disable"
}
database "${DB}" {
  user "${USER}" {
    authentication "scram-sha-256"
    password "${PASSWORD}"
    storage "postgres_server"
    storage_user "${USER}"
    storage_password "${PASSWORD}"
    pool "transaction"
    pool_size ${POOL_SIZE}
    client_fwd_error yes
  }
}
`);
    run(IMAGES.odyssey, `-v ${dir}/odyssey.conf:/etc/odyssey/odyssey.conf`);
  } else {
    user = `${USER}.${TENANT}`;
    const jwt = () => {
      const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const h = b({ alg: 'HS256', typ: 'JWT' }), p = b({ iss: 'supabase', role: 'anon', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 });
      return `${h}.${p}.${createHmac('sha256', 'dev').update(`${h}.${p}`).digest('base64url')}`;
    };
    sh(`docker run -d --name ${META} --network ${NET} -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=postgres ${IMAGES.pg19}`);
    await waitFor(async () => sh(`docker exec ${META} pg_isready -U postgres`, true).includes('accepting connections') && sh(`docker exec ${META} psql -U postgres -tAc "create schema if not exists _supavisor"`, true).includes('CREATE'), 'supavisor metadata database');
    const env = {
      RLIMIT_NOFILE: '', PORT: '4000', PROXY_PORT_TRANSACTION: '6432', PROXY_PORT_SESSION: '5452',
      DATABASE_URL: `ecto://postgres:postgres@${META}:5432/postgres`, CLUSTER_POSTGRES: 'true',
      SECRET_KEY_BASE: '12345678901234567890121234567890123456789012345678903212345678901234567890123456789032123456789012345678901234567890323456789032',
      VAULT_ENC_KEY: '12345678901234567890123456789032', API_JWT_SECRET: 'dev', METRICS_JWT_SECRET: 'dev', REGION: 'local', ERL_AFLAGS: '-proto_dist inet_tcp',
    };
    run(IMAGES.supavisor, `-p 127.0.0.1:4000:4000 ${Object.entries(env).map(([k, v]) => `-e ${k}=${JSON.stringify(v)}`).join(' ')}`, 'sh -c "/app/bin/migrate && /app/bin/server"');
    await waitFor(async () => (await fetch('http://127.0.0.1:4000/api/health')).ok, 'supavisor management API');
    const r = await fetch(`http://127.0.0.1:4000/api/tenants/${TENANT}`, { method: 'PUT', headers: { authorization: `Bearer ${jwt()}`, 'content-type': 'application/json' }, body: JSON.stringify({ tenant: {
      db_host: ADMIN_HOST, db_port: SERVER_PORT, db_database: DB, ip_version: 'auto', enforce_ssl: false, require_user: false,
      auth_query: 'SELECT rolname, rolpassword FROM pg_authid WHERE rolname=$1;', default_pool_size: POOL_SIZE,
      users: [{ db_user: USER, db_password: PASSWORD, pool_size: POOL_SIZE, mode_type: 'transaction', is_manager: true }] } }) });
    if (r.status >= 300) throw new Error(`tenant creation failed: ${r.status} ${(await r.text()).slice(0, 300)}`);
  }
  const conn: ConnOptions = { host: '127.0.0.1', port: CLIENT_PORT, user, password: PASSWORD, database: DB };
  const down = async () => { sh(`docker rm -f ${POOLER} ${META}`, true); await cproxy.stop(); await sproxy.stop(); };
  try {
    await waitFor(async () => {
      if (!sh(`docker ps -q -f name=^${POOLER}$`, true).trim()) throw new Error('container exited: ' + sh(`docker logs ${POOLER} 2>&1 | tail -15`, true));
      const c = await PgConn.connect({ ...conn, connectTimeoutMs: 5000 });
      c.write(new Uint8Array([81, 0, 0, 0, 13, 115, 101, 108, 101, 99, 116, 32, 49, 0])); // Query "select 1"
      const r = await c.collect(1, 8000); c.close();
      return r.end === 'ok' && r.msgs.some((m) => m.type === 'D');
    }, `${id} to answer select 1`);
  } catch (e) {
    const logs = sh(`docker logs ${POOLER} 2>&1 | tail -30`, true);
    await down();
    throw new Error(`${(e as Error).message}\n--- pooler log ---\n${logs}`);
  }
  return { id, conn, cancelHop: sproxy, clientHop: cproxy, pg, serverVersion, count, down };
}
