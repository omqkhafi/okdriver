// Is a schema change reported in the OK packet (SESSION_TRACK_SCHEMA) on a connection opened without a database?
// The wire client is FS-18's, imported unchanged.
// Usage: bun scripts/schema-tracking.ts   (needs Docker; starts and removes its own two servers; rewrites results/schema-tracking.json)
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { connect } from '../../fs-18/wire/connect.ts';

const PW = 'p2t13pw'; // throwaway, for containers that exist only during the run
const SERVERS = [
  { id: 'my84', image: 'mysql:8.4', env: 'MYSQL', port: 55620 },
  { id: 'ma114', image: 'mariadb:11.4', env: 'MARIADB', port: 55621 },
];
const RUNS = 5;
const SCHEMA = 1; // SESSION_TRACK_SCHEMA; its data is one length-encoded string (names here are under 251 bytes)
const COM_INIT_DB = 0x02;
type Conn = Awaited<ReturnType<typeof connect>>;

const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8' });
const open = (port: number): Promise<Conn> => connect({ host: '127.0.0.1', port, user: 'root', password: PW, charset: 45 });
const cell = async (c: Conn, sql: string): Promise<string> => String((await c.rows(sql))[0]![0]);
/** The schema names reported since the last call. */
const reported = (c: Conn): string[] => c.sessionLog.splice(0).filter((e) => e.type === SCHEMA).map((e) => e.data.subarray(1).toString());

const CASES = [
  { id: 'use', global: 'ON', prepare: [], choose: async (c: Conn) => void (await c.query('USE db_b')) },
  {
    id: 'com-init-db', global: 'ON', prepare: [],
    choose: async (c: Conn) => { await c.send(Buffer.concat([Buffer.from([COM_INIT_DB]), Buffer.from('db_b')]), 'ok'); await c.receive(); },
  },
  { id: 'global-off', global: 'OFF', prepare: [], choose: async (c: Conn) => void (await c.query('USE db_b')) },
  { id: 'global-off-session-on', global: 'OFF', prepare: ['SET session_track_schema=1'], choose: async (c: Conn) => void (await c.query('USE db_b')) },
];

const out: unknown[] = [];
for (const server of SERVERS) {
  const name = `p2t13-${server.id}`;
  docker('rm', '-f', name);
  const run = docker('run', '-d', '--name', name, '-p', `127.0.0.1:${server.port}:3306`, '-e', `${server.env}_ROOT_PASSWORD=${PW}`, '-e', `${server.env}_ROOT_HOST=%`, server.image);
  if (run.status !== 0) throw new Error(run.stderr);
  try {
    let admin: Conn | undefined;
    for (const end = Date.now() + 120_000; admin === undefined; ) {
      try { admin = await open(server.port); } catch (e) { if (Date.now() > end) throw e; await new Promise((r) => setTimeout(r, 500)); }
    }
    await admin.query('CREATE DATABASE db_b');
    const version = await cell(admin, 'SELECT VERSION()');
    for (const test of CASES) {
      await admin.query(`SET GLOBAL session_track_schema=${test.global}`);
      const seen: object[] = [];
      for (let i = 0; i < RUNS; i++) {
        const c = await open(server.port);
        for (const sql of test.prepare) await c.query(sql);
        reported(c);
        await test.choose(c);
        const onChange = reported(c);
        await c.resetConnection();
        const onReset = reported(c);
        const variableAfterReset = await cell(c, 'SELECT @@session.session_track_schema');
        await c.close();
        seen.push({ onChange, onReset, variableAfterReset });
      }
      const distinct = [...new Set(seen.map((s) => JSON.stringify(s)))];
      if (distinct.length !== 1) throw new Error(`${server.id} ${test.id}: runs differ ${distinct.join(' ')}`);
      out.push({ server: server.id, version, case: test.id, global: test.global, runs: RUNS, ...seen[0] });
    }
    await admin.close();
  } finally {
    docker('rm', '-f', name);
  }
}
writeFileSync(new URL('../results/schema-tracking.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
console.log(out.map((r) => JSON.stringify(r)).join('\n'));
