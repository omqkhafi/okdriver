// Does COM_RESET_CONNECTION keep the database that USE or COM_INIT_DB chose? The wire client is FS-18's, imported unchanged.
// Usage: bun scripts/reset-database.ts   (needs Docker; starts and removes its own two servers; rewrites results/reset-database.json)
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { connect } from '../../fs-18/wire/connect.ts';

const PW = 'p2t13pw'; // throwaway, for containers that exist only during the run
const SERVERS = [
  { id: 'my84', image: 'mysql:8.4', env: 'MYSQL', port: 55620 },
  { id: 'ma114', image: 'mariadb:11.4', env: 'MARIADB', port: 55621 },
];
const RUNS = 5;
const COM_INIT_DB = 0x02;
type Conn = Awaited<ReturnType<typeof connect>>;

const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8' });
const open = (port: number, database?: string): Promise<Conn> =>
  connect({ host: '127.0.0.1', port, user: 'root', password: PW, charset: 45, ...(database === undefined ? {} : { database }) });
const cell = async (c: Conn, sql: string): Promise<string | null> => {
  const v = (await c.rows(sql))[0]![0];
  return v === null ? null : String(v);
};
async function initDb(c: Conn, database: string): Promise<void> {
  await c.send(Buffer.concat([Buffer.from([COM_INIT_DB]), Buffer.from(database)]), 'ok');
  const reply = (await c.receive())[0]!;
  if (reply.kind !== 'ok') throw new Error(`COM_INIT_DB ${database}: ${reply.kind}`);
}

const CASES = [
  { id: 'use', connectWith: 'db_a', choose: (c: Conn) => c.query('USE db_b') },
  { id: 'com-init-db', connectWith: 'db_a', choose: (c: Conn) => initDb(c, 'db_b') },
  { id: 'use-without-connect-database', connectWith: undefined, choose: (c: Conn) => c.query('USE db_b') },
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
    await admin.query('CREATE DATABASE db_a');
    await admin.query('CREATE DATABASE db_b');
    const version = await cell(admin, 'SELECT VERSION()');
    await admin.close();
    for (const test of CASES) {
      const seen: object[] = [];
      for (let i = 0; i < RUNS; i++) {
        const c = await open(server.port, test.connectWith);
        await c.query('SET @planted = 1');
        await test.choose(c);
        const chosen = await cell(c, 'SELECT DATABASE()');
        await c.resetConnection();
        const afterReset = await cell(c, 'SELECT DATABASE()');
        const variableAfterReset = await cell(c, 'SELECT @planted'); // null shows that the reset ran
        let afterInitDb: string | null = null;
        if (test.connectWith !== undefined) {
          await initDb(c, test.connectWith);
          afterInitDb = await cell(c, 'SELECT DATABASE()');
        }
        await c.close();
        seen.push({ chosen, afterReset, variableAfterReset, afterInitDb });
      }
      const distinct = [...new Set(seen.map((s) => JSON.stringify(s)))];
      if (distinct.length !== 1) throw new Error(`${server.id} ${test.id}: runs differ ${distinct.join(' ')}`);
      out.push({ server: server.id, version, case: test.id, connectWith: test.connectWith ?? null, runs: RUNS, ...seen[0] });
    }
  } finally {
    docker('rm', '-f', name);
  }
}
writeFileSync(new URL('../results/reset-database.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
console.table(out);
