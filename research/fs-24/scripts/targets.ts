// A target is a server, reached directly or through a proxy. Every path ends in one delay hop in front of the server.
import { readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { connect, type ConnectOptions } from '../wire/connect.ts';
import { DelayProxy } from './lib/proxy.ts';
import { ROOT, WORK } from './lib/paths.ts';

export interface Server { id: string; family: 'mysql' | 'mariadb'; image: string; port: number }
export const SERVERS: Server[] = JSON.parse(readFileSync(ROOT + 'scripts/servers.json', 'utf8'));
const PROXYSQL = 'proxysql/proxysql@sha256:87013d022a1ed025429ec1e1c910e6bff9d93e6171e04080dbf4732447f2b793';
const MAXSCALE = 'mariadb/maxscale@sha256:b163bcf7a41c3a89eea0a688465eb924cbc52db91374abb0bc54e1fba69c37bd';
export const TARGETS = [
  ...SERVERS.map((s) => `direct-${s.id}`), ...SERVERS.map((s) => `proxysql-${s.id}`),
  'maxscale-ma114', 'maxscale-ma131', 'maxshared-ma114', 'maxshared-ma131',
];
export const sh = (cmd: string) => execSync(cmd, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Up { kind: string; server: Server; conn: ConnectOptions; hop: DelayProxy; serverVersion: string; proxyVersion?: string; down: () => Promise<void> }

function maxscaleConfig(hopPort: number, shared: boolean): string {
  const server = shared ? 'max_routing_connections=1\npersistpoolmax=1\npersistmaxtime=60s\n' : '';
  const service = shared ? 'idle_session_pool_time=0s\nmultiplex_timeout=30s\n' : '';
  return `[maxscale]\nthreads=1\nadmin_secure_gui=false\n[s1]\ntype=server\naddress=127.0.0.1\nport=${hopPort}\n${server}` +
    '[mon]\ntype=monitor\nmodule=mariadbmon\nservers=s1\nuser=mx\npassword=fs24-mx\nmonitor_interval=1s\n' +
    `[svc]\ntype=service\nrouter=readconnroute\nrouter_options=running\nservers=s1\nuser=mx\npassword=fs24-mx\n${service}` +
    '[lst]\ntype=listener\nservice=svc\nprotocol=MariaDBClient\nport=4006\n';
}

async function retry<T>(f: () => Promise<T>, n = 60): Promise<T> {
  for (let i = 0; ; i++) { try { return await f(); } catch (e) { if (i >= n) throw e; await sleep(1000); } }
}

export async function bringUp(target: string, hopPort = 35501): Promise<Up> {
  const [kind, sid] = target.split('-') as [string, string];
  const server = SERVERS.find((s) => s.id === sid)!;
  const hop = new DelayProxy(hopPort, server.port);
  await hop.start();
  const conn: ConnectOptions = { host: '127.0.0.1', port: hopPort, user: 'app', password: 'fs24-app', database: 'p' };
  const direct = await retry(() => connect({ ...conn, port: server.port }));
  const serverVersion = direct.greeting.serverVersion;
  await direct.close();
  let container: string | null = null;
  let proxyVersion: string | undefined;
  if (kind === 'proxysql') {
    container = 'fs24-proxysql';
    sh(`docker rm -f ${container} 2>/dev/null || true; docker run -d --name ${container} --network host ${PROXYSQL}`);
    const admin = await retry(() => connect({ host: '127.0.0.1', port: 6032, user: 'admin', password: 'admin' }));
    for (const q of [
      "set mysql-monitor_enabled='false'", 'load mysql variables to runtime', 'delete from mysql_servers',
      `insert into mysql_servers (hostgroup_id,hostname,port,max_connections) values (10,'127.0.0.1',${hopPort},1)`,
      'delete from mysql_users',
      "insert into mysql_users (username,password,default_hostgroup) values ('app','fs24-app',10),('other','fs24-app',10)",
      'load mysql servers to runtime', 'load mysql users to runtime',
    ]) await admin.query(q);
    await admin.close();
    conn.port = 6033;
    proxyVersion = 'ProxySQL 3.0.12';
  } else if (kind === 'maxscale' || kind === 'maxshared') {
    container = 'fs24-maxscale';
    mkdirSync(WORK, { recursive: true });
    writeFileSync(WORK + 'maxscale.cnf', maxscaleConfig(hopPort, kind === 'maxshared'));
    chmodSync(WORK + 'maxscale.cnf', 0o644);
    sh(`docker rm -f ${container} 2>/dev/null || true; docker run -d --name ${container} --network host -v ${WORK}maxscale.cnf:/etc/maxscale.cnf:ro ${MAXSCALE}`);
    conn.port = 4006;
    proxyVersion = 'MaxScale 24.02.9';
  }
  await retry(async () => { const c = await connect(conn); try { await c.query('select 1'); } finally { c.destroy(); } });
  return {
    kind, server, conn, hop, serverVersion, proxyVersion,
    down: async () => { if (container) sh(`docker rm -f ${container}`); await hop.stop(); },
  };
}
