// Servers, connections, corpus loading and the server-computed reference.
import { connect } from '../../wire/connect.ts';
import type { Connection } from '../../wire/shared/connection.ts';
import { casesFor, refExprFor, type Case, type Family } from './corpus.ts';
import servers from '../servers.json';

export interface Server { id: string; family: Family; image: string; tag: string; port: number; hg: number }
export const SERVERS = servers as Server[];
export const PW = 'fs09b-throwaway';
export const PROXY_PW = 'fs09b-proxy';
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function root(s: Server): Promise<Connection> {
  for (let i = 0; ; i++) {
    try { return await connect({ host: '127.0.0.1', port: s.port, user: 'root', password: PW }); } catch (e) { if (i > 90) throw e; await sleep(1000); }
  }
}
export const viaProxy = (s: Server): Promise<Connection> =>
  connect({ host: '127.0.0.1', port: 6033, user: `u${s.hg}`, password: PROXY_PW, database: 'fs09b' });
export const text = (v: unknown): string | null => (v === null ? null : Buffer.isBuffer(v) ? v.toString('utf8') : String(v));

/** The session every reference and load runs on: fixed, explicit settings. */
export async function fixedSession(c: Connection): Promise<void> {
  await c.query("SET NAMES utf8mb4");
  await c.query("SET time_zone = '+00:00'");
  await c.query("SET sql_mode = ''");
}

export async function load(s: Server): Promise<void> {
  const c = await root(s);
  await fixedSession(c);
  await c.query('DROP DATABASE IF EXISTS fs09b');
  await c.query('CREATE DATABASE fs09b');
  await c.query('USE fs09b');
  for (const cs of casesFor(s.family)) {
    await c.query(`CREATE TABLE t_${cs.id} (id INT PRIMARY KEY, c ${cs.ddl})`);
    const vals = ['NULL', ...cs.values];
    for (let i = 0; i < vals.length; i++) await c.query(`INSERT INTO t_${cs.id} VALUES (${i}, ${vals[i]})`);
  }
  await c.close();
}

export async function reference(c: Connection, cs: Case): Promise<(string | null)[]> {
  const rows = await c.rows(`SELECT ${refExprFor(cs)} FROM fs09b.t_${cs.id} ORDER BY id`);
  return rows.map((r) => text(r[0]));
}

/** The server's utf8mb3 and utf8mb4 collation ids (a driver would ship them as a table). */
export async function utf8Ids(c: Connection, f: Family): Promise<Set<number>> {
  const t = f === 'mariadb' ? 'COLLATION_CHARACTER_SET_APPLICABILITY' : 'COLLATIONS';
  const rows = await c.rows(`SELECT ID FROM information_schema.${t} WHERE CHARACTER_SET_NAME IN ('utf8mb3','utf8mb4')`);
  return new Set(rows.map((r) => Number(text(r[0]))).filter((n) => Number.isFinite(n)));
}

export async function setupProxy(): Promise<{ version: string }> {
  let admin: Connection | null = null;
  for (let i = 0; !admin; i++) { try { admin = await connect({ host: '127.0.0.1', port: 6032, user: 'admin', password: 'admin' }); } catch (e) { if (i > 60) throw e; await sleep(1000); } }
  for (const s of SERVERS) {
    const a = await root(s);
    await a.query(`DROP USER IF EXISTS 'u${s.hg}'@'%'`);
    await a.query(`CREATE USER 'u${s.hg}'@'%' IDENTIFIED BY '${PROXY_PW}'`);
    await a.query(`GRANT ALL ON *.* TO 'u${s.hg}'@'%'`);
    await a.close();
  }
  const run = (sql: string) => admin!.query(sql);
  await run('delete from mysql_servers');
  await run('delete from mysql_users');
  for (const s of SERVERS) {
    // one backend connection per server, so two clients share it (multiplexing) whenever ProxySQL allows it
    await run(`insert into mysql_servers (hostgroup_id, hostname, port, max_connections) values (${s.hg}, '127.0.0.1', ${s.port}, 1)`);
    await run(`insert into mysql_users (username, password, default_hostgroup) values ('u${s.hg}', '${PROXY_PW}', ${s.hg})`);
  }
  await run('load mysql servers to runtime');
  await run('load mysql users to runtime');
  const version = String(text((await admin.rows("select variable_value from global_variables where variable_name='admin-version'"))[0]?.[0] ?? null));
  await admin.close();
  return { version };
}
