// Records spec/change-stream/samples/*.sample.json with the FS-11 readers through the FS-11 cutting proxy.
// Research code. It is a recording of the event form, not a measurement and not a correctness check.
// Usage (from the repository root, with Docker): bun research/fs-11/scripts/record-samples.ts [unit ...]
// LSNs, GTIDs, offsets, ids and times differ from run to run; the workload and the cases do not.
//
// The readers' deliveries are written unchanged except for what the contract (ADR 069) names differently
// or adds after FS-11:
//   - the MariaDB position field `gtid` is written as `gtids`;
//   - row and relation events get `schemaVersion`, a digest of the table metadata the reader received
//     (PostgreSQL: the relation message; MySQL and MariaDB: the table map);
//   - only the first heartbeat of a connection is kept.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { cliSql, MIRROR, sh, sleep, startUnit, stopUnit, type Running } from '../lib/servers.ts';
import { CutProxy, type Plan } from '../lib/proxy.ts';
import type { CommonEvent, Engine, Position, Reader } from '../lib/types.ts';
import { PgOutputReader } from '../readers/pgoutput.ts';
import { MySqlReader } from '../readers/mysql.ts';
import { MariaDbReader } from '../readers/mariadb.ts';

const DIGESTS: Record<string, string> = {
  pg19: 'sha256:a3b48114862b375a73475637947e96ac529f8833eb805f85e9b3c7257e5f03e8',
  mysql97: 'sha256:5f4a2cb7e07ec00c119d129fea05b4f6013017ff1967eec9754c33dbb076be96',
  mariadb118: 'sha256:2b25eed044d8a905fc485627cd479a424b44561ae5f5a39b63cc3e89edbb20d8',
  mariadb1011: 'sha256:c337adf7a93246ddfda55015e45c8c7a0c7cb04674e4fcde7f8c471dd4f1cf71',
};
const IMAGES: Record<string, string> = { pg19: 'postgres:19', mysql97: 'mysql:9.7', mariadb118: 'mariadb:11.8', mariadb1011: 'mariadb:10.11' };
const OUT = path.resolve(import.meta.dir, '../../../spec/change-stream/samples');
const LAST_ID = '99999';

const CASES: { id: string; acknowledgeEvery: number; plan: Plan | null }[] = [
  { id: 'clean', acknowledgeEvery: 1, plan: null },
  { id: 'cut-before-commit', acknowledgeEvery: 1, plan: { cls: 'before-commit', commits: 1, extra: 0 } },
  { id: 'cut-mid-transaction', acknowledgeEvery: 1, plan: { cls: 'mid-txn', commits: 1, extra: 2 } },
  { id: 'cut-after-commit', acknowledgeEvery: 1, plan: { cls: 'after-commit', commits: 1, extra: 0 } },
  { id: 'cut-between-transactions', acknowledgeEvery: 1, plan: { cls: 'random', commits: 0, extra: 0 } },
  { id: 'cut-with-late-acknowledgement', acknowledgeEvery: 2, plan: { cls: 'before-commit', commits: 1, extra: 0 } },
];

/** 3000 fixed bytes that do not compress, so PostgreSQL stores them out of line. */
const LARGE = Array.from({ length: 94 }, (_, i) => createHash('sha256').update(`fs11-${i}`).digest('hex')).join('').slice(0, 6000);

function workload(engine: Engine): string {
  const pg = engine === 'postgres';
  const columns = pg
    ? 'id int PRIMARY KEY, name text, qty int, price numeric(10,2), seen timestamp(0), doc bytea'
    : 'id int PRIMARY KEY, name varchar(40), qty int, price decimal(10,2), seen datetime, doc longblob';
  return [
    `CREATE TABLE item (${columns});`,
    `CREATE TABLE item_full (${columns});`,
    ...(pg
      ? ['ALTER TABLE item_full REPLICA IDENTITY FULL;', 'CREATE PUBLICATION fs11pub FOR ALL TABLES;', ...CASES.map((_, i) => `SELECT pg_create_logical_replication_slot('fs11_r${i}', 'pgoutput');`)]
      : []),
  ].join('\n');
}

function changes(engine: Engine): string {
  const bytes = (hex: string) => (engine === 'postgres' ? `decode('${hex}','hex')` : `x'${hex}'`);
  return [
    `BEGIN; INSERT INTO item VALUES (1,'alpha',10,12.50,'2026-01-02 03:04:05',NULL), (2,'café',NULL,NULL,NULL,${bytes('00ff41')}); COMMIT;`,
    `BEGIN; INSERT INTO item VALUES (6,'large',1,NULL,NULL,${bytes(LARGE)}); INSERT INTO item_full VALUES (6,'large',1,NULL,NULL,${bytes(LARGE)}); COMMIT;`,
    'BEGIN; UPDATE item SET qty=4242 WHERE id=6; UPDATE item_full SET qty=4242 WHERE id=6; COMMIT;',
    "BEGIN; INSERT INTO item (id,name) VALUES (900,'rolled back'); UPDATE item SET name='rolled back' WHERE id=1; ROLLBACK;",
    'BEGIN; UPDATE item SET id=106 WHERE id=6; DELETE FROM item WHERE id=2; COMMIT;',
    'ALTER TABLE item ADD COLUMN note VARCHAR(40);',
    "BEGIN; INSERT INTO item (id,name,note) VALUES (8,'after ddl','n'); COMMIT;",
    `BEGIN; INSERT INTO item (id,name) VALUES (${LAST_ID},'last'); COMMIT;`,
  ].join('\n');
}

/** Creates the tables, takes the start position of each case, then applies the changes. */
async function prepare(r: Running): Promise<Position[]> {
  const engine = r.def.engine;
  const setup = await cliSql(r, workload(engine));
  let starts: Position[];
  if (engine === 'postgres') {
    const lsns = [...setup.matchAll(/\(fs11_r\d+,([0-9A-F]+\/[0-9A-F]+)\)/g)].map((m) => m[1]!);
    if (lsns.length !== CASES.length) throw new Error('slots: ' + setup);
    starts = lsns.map((lsn) => ({ engine, lsn }));
  } else {
    const status = (await cliSql(r, engine === 'mysql' ? 'SHOW BINARY LOG STATUS;' : 'SHOW MASTER STATUS;')).split('\t');
    const file = status[0]!; const offset = Number(status[1]);
    const set = (await cliSql(r, `SELECT @@global.${engine === 'mysql' ? 'gtid_executed' : 'gtid_binlog_pos'};`)).replace(/\\n|\s/g, '');
    starts = CASES.map(() => (engine === 'mysql' ? { engine, file, offset, gtidSet: set } : { engine: 'mariadb', file, offset, gtid: set }));
  }
  await cliSql(r, changes(engine));
  return starts;
}

const makeReader = (engine: Engine, port: number, i: number): Reader => {
  const o = { host: '127.0.0.1', port, slot: `fs11_r${i}`, publication: 'fs11pub', serverId: 7000 + i, heartbeatMs: 400 };
  return engine === 'postgres' ? new PgOutputReader(o) : engine === 'mysql' ? new MySqlReader(o) : new MariaDbReader(o);
};

interface Connection { startPosition: Position; end: 'cut' | 'stopped-by-consumer'; cutState?: string; events: CommonEvent[] }

async function recordCase(r: Running, i: number, start: Position) {
  const c = CASES[i]!;
  const proxy = new CutProxy(r.def.port, r.def.engine);
  const reader = makeReader(r.def.engine, await proxy.listen(), i);
  const connections: Connection[] = [];
  let acked = start; let commits = 0; let finishedAt = 0;
  proxy.arm(c.plan);
  for (let n = 0; n < 8 && !finishedAt; n++) {
    const events: CommonEvent[] = [];
    const startPosition = acked;
    const sink = (batch: CommonEvent[]) => {
      for (const e of batch) {
        if (e.kind === 'heartbeat' && events.some((x) => x.kind === 'heartbeat')) continue;
        events.push(e);
        if (e.kind === 'insert' && e.after?.[0]?.t === 'int' && e.after[0].v === LAST_ID) finishedAt = -1;
        if (e.kind !== 'commit') continue;
        if (finishedAt === -1) finishedAt = performance.now();
        if (++commits % c.acknowledgeEvery === 0) { acked = e.resume; reader.ack(acked); }
      }
    };
    let done = false;
    const running = reader.run(startPosition, sink).finally(() => { done = true; });
    const deadline = performance.now() + 15000;
    while (!done && !(finishedAt > 0 && performance.now() - finishedAt > 1000)) {
      if (performance.now() > deadline) throw new Error(`${c.id}: the reader did not finish`);
      await sleep(20);
    }
    reader.stop();
    const end = await running;
    const cut = proxy.traces.at(-1)!.cut;
    if (!cut && end.how === 'error') throw new Error(`${c.id}: ${end.error}`);
    connections.push({ startPosition, end: cut ? 'cut' : 'stopped-by-consumer', ...(cut ? { cutState: cut.observed } : {}), events });
  }
  proxy.close();
  if (!finishedAt) throw new Error(`${c.id}: the last transaction did not arrive`);
  return { id: c.id, acknowledgeEvery: c.acknowledgeEvery, connections };
}

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

/** The three adaptations named at the top of this file. */
function toContract(cases: Awaited<ReturnType<typeof recordCase>>[]): unknown {
  for (const c of cases) {
    const relations = new Map<string, string>(); // PostgreSQL: the version the last relation message set, per table
    for (const connection of c.connections) {
      for (const e of connection.events as any[]) {
        if (e.kind === 'relation' && e.table) {
          e.schemaVersion = digest([e.columns, e.ext.typeOids, e.ext.typmods, e.ext.replicaIdentity]);
          relations.set(e.table.name, e.schemaVersion);
        } else if (e.kind === 'insert' || e.kind === 'update' || e.kind === 'delete') {
          e.schemaVersion = e.pos.engine === 'postgres' ? relations.get(e.table.name) : digest([e.columns ?? null, e.ext.typeCodes, e.ext.typeMeta]);
          if (!e.schemaVersion) throw new Error(`no schema version for ${e.table.name}`);
        }
      }
    }
  }
  return JSON.parse(JSON.stringify(cases, (key, value) => (value?.engine === 'mariadb' && value.gtid !== undefined ? (({ gtid, ...rest }) => ({ ...rest, gtids: gtid }))(value) : value)));
}

for (const unit of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(IMAGES)) {
  const repo = `${MIRROR}/${IMAGES[unit]!.split(':')[0]}`;
  for (const args of [['pull', '-q', `${repo}@${DIGESTS[unit]}`], ['tag', `${repo}@${DIGESTS[unit]}`, `${MIRROR}/${IMAGES[unit]}`]]) {
    const x = await sh('docker', args, { timeoutMs: 600000 });
    if (x.code) throw new Error(x.err);
  }
  const r = await startUnit(unit);
  try {
    const starts = await prepare(r);
    const cases = [];
    for (let i = 0; i < CASES.length; i++) cases.push(await recordCase(r, i, starts[i]!));
    const version = r.def.engine === 'mysql' || r.def.engine === 'mariadb' ? r.version.split('\t')[0] : r.version;
    const recording = { format: 'okdriver-change-stream-recording/1', engine: r.def.engine, server: version, image: `${IMAGES[unit]}@${DIGESTS[unit]}`, recorded: new Date().toISOString().slice(0, 10), reader: 'research/fs-11/readers', cases: toContract(cases) };
    writeFileSync(path.join(OUT, `${unit}.sample.json`), JSON.stringify(recording) + '\n');
    console.log(unit, cases.map((c) => `${c.id}:${c.connections.map((n) => n.events.length).join('+')}`).join(' '));
  } finally { await stopUnit(r); }
}
