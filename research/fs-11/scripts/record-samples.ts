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
//   - a heartbeat gets `resume`: on PostgreSQL the keepalive's walEnd, on MySQL and MariaDB (whose heartbeat
//     names a file and an offset only) the resume position of the last delivered commit, or the start position,
//     with the heartbeat's file and offset;
//   - only the first heartbeat of a connection is kept, and one the consumer acknowledged.
//
// Two cases are not the readers alone. `idle-acknowledged-heartbeat` acknowledges a heartbeat after the source
// went idle and restarts from it. `snapshot-then-stream` takes a snapshot in this script (the readers have
// none), commits a row between the snapshot point and the read, and streams from the snapshot's position.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { cliSql, MIRROR, sh, sleep, startUnit, stopUnit, type Running } from '../lib/servers.ts';
import { CutProxy, type Plan } from '../lib/proxy.ts';
import { connect } from '../lib/mywire/connect.ts';
import { PgConn } from '../lib/pg/client.ts';
import { query } from '../lib/pg/wire.ts';
import { lsnToBig, type CommonEvent, type Engine, type Position, type Reader } from '../lib/types.ts';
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
  { id: 'idle-acknowledged-heartbeat', acknowledgeEvery: 1, plan: null },
];
const IDLE = 'idle-acknowledged-heartbeat';
const SNAPSHOT_SLOT = 'fs11_snap';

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

const makeReader = (engine: Engine, port: number, i: number, slot = `fs11_r${i}`): Reader => {
  const o = { host: '127.0.0.1', port, slot, publication: 'fs11pub', serverId: 7000 + i, heartbeatMs: 400 };
  return engine === 'postgres' ? new PgOutputReader(o) : engine === 'mysql' ? new MySqlReader(o) : new MariaDbReader(o);
};

interface Connection { startPosition?: Position; end: 'cut' | 'stopped-by-consumer'; cutState?: string; events: any[] }

/** The resume position a heartbeat carries. The reader's event has none: it is derived here. */
const heartbeatResume = (e: CommonEvent, last: Position): any =>
  e.pos.engine === 'postgres' ? { ...e.pos } : { ...last, file: e.pos.file, offset: (e.pos as { offset: number }).offset };

async function until(what: string, done: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = performance.now() + 15000;
  while (!(await done())) {
    if (performance.now() > deadline) throw new Error(`timed out: ${what}`);
    await sleep(20);
  }
}

/** WAL or binlog that the stream does not deliver, so a PostgreSQL walEnd moves past the last commit. */
async function unrelatedWrite(r: Running): Promise<void> {
  if (r.def.engine !== 'postgres') return;
  const x = await sh('docker', ['exec', r.name, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-c', 'CREATE TABLE IF NOT EXISTS elsewhere (id int)', '-c', 'INSERT INTO elsewhere SELECT generate_series(1,100)']);
  if (x.code) throw new Error(x.err);
}

/** Receives everything, acknowledges a heartbeat of the idle source, restarts from it and receives one more row. */
async function recordIdle(r: Running, i: number, start: Position) {
  const proxy = new CutProxy(r.def.port, r.def.engine);
  const reader = makeReader(r.def.engine, await proxy.listen(), i);
  proxy.arm(null);
  const connections: Connection[] = [];
  let acked: any = start;

  const events: any[] = [];
  let lastCommit: any = start; let finished = false; let wrote = false; let beat: any;
  const first = reader.run(start, (batch) => {
    for (const e of batch) {
      if (e.kind === 'heartbeat') {
        const resume = heartbeatResume(e, lastCommit);
        const idle = wrote && (e.pos.engine !== 'postgres' || e.pos.lsn !== lastCommit.lsn);
        if (idle && !beat) { beat = resume; events.push({ ...e, resume }); acked = resume; reader.ack(acked); }
        else if (!events.some((x) => x.kind === 'heartbeat')) events.push({ ...e, resume });
        continue;
      }
      events.push(e);
      if (e.kind === 'insert' && e.after?.[0]?.t === 'int' && e.after[0].v === LAST_ID) finished = true;
      else if (e.kind === 'commit') { lastCommit = e.resume; acked = e.resume; reader.ack(acked); }
    }
  });
  await until('the last transaction', () => finished && events.at(-1)?.kind === 'commit');
  await unrelatedWrite(r);
  wrote = true;
  await until('an idle heartbeat', () => !!beat);
  if (r.def.engine === 'postgres') {
    // the source took the heartbeat position as the slot's flush position
    await until('confirmed_flush_lsn', async () => lsnToBig((await cliSql(r, `SELECT confirmed_flush_lsn FROM pg_replication_slots WHERE slot_name='fs11_r${i}';`)).trim()) === lsnToBig(beat.lsn));
  }
  reader.stop();
  await first;
  connections.push({ startPosition: start, end: 'stopped-by-consumer', events });

  const after: any[] = [];
  const second = reader.run(acked, (batch) => {
    for (const e of batch) {
      if (e.kind === 'heartbeat') { if (!after.some((x) => x.kind === 'heartbeat')) after.push({ ...e, resume: heartbeatResume(e, acked) }); continue; }
      after.push(e);
    }
  });
  const startPosition = acked;
  await cliSql(r, "INSERT INTO item (id,name) VALUES (100000,'after idle');");
  await until('the row after the heartbeat', () => after.some((e) => e.kind === 'commit'));
  reader.stop();
  await second;
  proxy.close();
  if (after.filter((e) => e.kind === 'commit').length !== 1) throw new Error('the restart from the heartbeat delivered more than the new row');
  connections.push({ startPosition, end: 'stopped-by-consumer', events: after });
  return { id: IDLE, acknowledgeEvery: 1, connections };
}

/** The values of one row of a PostgreSQL DataRow message. */
const dataRow = (b: Uint8Array): string[] => {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 2;
  return Array.from({ length: dv.getInt16(0) }, () => {
    const n = dv.getInt32(o); o += 4;
    const s = Buffer.from(b.subarray(o, o + Math.max(n, 0))).toString('utf8'); o += Math.max(n, 0);
    return s;
  });
};

/** A snapshot of one table bound to a position, then the stream from that position. */
async function recordSnapshot(r: Running) {
  const engine = r.def.engine;
  const pg = engine === 'postgres';
  const schema = pg ? 'public' : 'fs11';
  await cliSql(r, `CREATE TABLE snap (id int PRIMARY KEY, name ${pg ? 'text' : 'varchar(40)'}); INSERT INTO snap VALUES (1,'alpha'), (2,'beta');`);
  const between = "INSERT INTO snap VALUES (3,'committed during the snapshot');";
  let point: any; let rows: string[][]; let startExt: object = {};
  if (pg) {
    const repl = await PgConn.connect({ host: '127.0.0.1', port: r.def.port, user: 'postgres', password: '', database: 'fs11', params: { replication: 'database' }, appName: 'fs11-snapshot' });
    repl.write(query(`CREATE_REPLICATION_SLOT ${SNAPSHOT_SLOT} LOGICAL pgoutput (SNAPSHOT 'export')`));
    const reply = await repl.collect(1);
    const row = reply.msgs.find((m) => m.type === 'D');
    if (!row) throw new Error('no slot row');
    const [, lsn, snapshotName] = dataRow(row.body);
    point = { engine, lsn };
    startExt = { snapshotName };
    await cliSql(r, between);
    const out = await cliSql(r, `BEGIN ISOLATION LEVEL REPEATABLE READ; SET TRANSACTION SNAPSHOT '${snapshotName}'; SELECT id, name FROM snap ORDER BY id; COMMIT;`);
    rows = out.trim().split('\n').map((l) => l.split('|'));
    repl.destroy();
  } else {
    const conn = await connect({ host: '127.0.0.1', port: r.def.port, user: 'root', password: '', database: 'fs11', connectTimeoutMs: 8000 });
    await conn.query('FLUSH TABLES WITH READ LOCK'); // no commit between the read view and the position
    await conn.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
    const set = String((await conn.rows(`SELECT @@global.${engine === 'mysql' ? 'gtid_executed' : 'gtid_binlog_pos'}`))[0]![0]).replace(/\s/g, '');
    const status = (await conn.rows(engine === 'mysql' ? 'SHOW BINARY LOG STATUS' : 'SHOW MASTER STATUS'))[0]!;
    point = { engine, file: String(status[0]), offset: Number(status[1]), ...(engine === 'mysql' ? { gtidSet: set } : { gtid: set }) };
    await conn.query('UNLOCK TABLES');
    await cliSql(r, between);
    rows = (await conn.rows('SELECT id, name FROM snap ORDER BY id')).map((row) => row.map(String));
    await conn.query('COMMIT');
    conn.destroy();
  }
  if (rows.length !== 2) throw new Error(`the snapshot read ${rows.length} rows`);
  const pos = pg ? { ...point } : { engine, file: point.file, offset: point.offset };
  const table = { schema, name: 'snap' };
  const schemaVersion = digest(['id', 'name', pg ? 'int4,text' : 'int,varchar(40)']);
  const snapshot = [
    { kind: 'snapshot-start', pos, tables: [table], ext: startExt },
    ...rows.map(([id, name]) => ({ kind: 'snapshot-row', pos, table, after: [{ t: 'int', v: id }, { t: 'text', v: name }], columns: ['id', 'name'], schemaVersion, ext: {} })),
    { kind: 'snapshot-end', pos, resume: point, ext: {} },
  ];

  const proxy = new CutProxy(r.def.port, engine);
  const reader = makeReader(engine, await proxy.listen(), 90, SNAPSHOT_SLOT);
  proxy.arm(null);
  reader.ack(point);
  const events: any[] = [];
  const running = reader.run(point, (batch) => { for (const e of batch) if (e.kind !== 'heartbeat') events.push(e); });
  await until('the row committed during the snapshot', () => events.some((e) => e.kind === 'commit'));
  reader.stop();
  await running;
  proxy.close();
  if (events.filter((e) => e.kind === 'insert').map((e) => e.after[0].v).join() !== '3') throw new Error('the stream did not start at the snapshot');
  return { id: 'snapshot-then-stream', acknowledgeEvery: 1, connections: [{ end: 'stopped-by-consumer', events: snapshot }, { startPosition: point, end: 'stopped-by-consumer', events }] as Connection[] };
}

async function recordCase(r: Running, i: number, start: Position): Promise<{ id: string; acknowledgeEvery: number; connections: Connection[] }> {
  const c = CASES[i]!;
  if (c.id === IDLE) return recordIdle(r, i, start);
  const proxy = new CutProxy(r.def.port, r.def.engine);
  const reader = makeReader(r.def.engine, await proxy.listen(), i);
  const connections: Connection[] = [];
  let acked = start; let commits = 0; let finishedAt = 0;
  proxy.arm(c.plan);
  for (let n = 0; n < 8 && !finishedAt; n++) {
    const events: any[] = [];
    const startPosition = acked;
    let delivered = startPosition;
    const sink = (batch: CommonEvent[]) => {
      for (const e of batch) {
        if (e.kind === 'heartbeat') {
          if (!events.some((x) => x.kind === 'heartbeat')) events.push({ ...e, resume: heartbeatResume(e, delivered) });
          continue;
        }
        events.push(e);
        if (e.kind === 'insert' && e.after?.[0]?.t === 'int' && e.after[0].v === LAST_ID) finishedAt = -1;
        if (e.kind !== 'commit') continue;
        delivered = e.resume;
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
    cases.push(await recordSnapshot(r));
    const version = r.def.engine === 'mysql' || r.def.engine === 'mariadb' ? r.version.split('\t')[0] : r.version;
    const recording = { format: 'okdriver-change-stream-recording/1', engine: r.def.engine, server: version, image: `${IMAGES[unit]}@${DIGESTS[unit]}`, recorded: new Date().toISOString().slice(0, 10), reader: 'research/fs-11/readers', cases: toContract(cases) };
    writeFileSync(path.join(OUT, `${unit}.sample.json`), JSON.stringify(recording) + '\n');
    console.log(unit, cases.map((c) => `${c.id}:${c.connections.map((n) => n.events.length).join('+')}`).join(' '));
  } finally { await stopUnit(r); }
}
