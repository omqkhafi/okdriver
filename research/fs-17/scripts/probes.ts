// Probes: what each candidate mechanism needs and what it carries, observed on the pinned servers. Facts, not the rule.
//   bun scripts/probes.ts     writes results/probes.json
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { PgConn } from './lib/pg/client.ts';
import { query, decodeDataRow, decodeError } from './lib/pg/wire.ts';
import { MyConn, MyError } from './lib/mysql.ts';
import { ROOT, rulesSha256, startUnit, stopUnit, cliSql, sh, sleep, type Profile, type Running } from './lib/servers.ts';

interface Probe { id: string; unit: string; profile: string; what: string; observed: unknown }
const probes: Probe[] = [];
const add = (id: string, r: Running, what: string, observed: unknown) => { probes.push({ id, unit: r.def.id, profile: r.profile, what, observed }); console.log(id, r.def.id, r.profile, JSON.stringify(observed).slice(0, 300)); };

async function pgq(c: PgConn, sql: string): Promise<{ rows: (string | null)[][]; error?: string }> {
  c.write(query(sql)); const col = await c.collect(1, 8000);
  const e = col.msgs.find((m) => m.type === 'E');
  return { rows: col.msgs.filter((m) => m.type === 'D').map((m) => decodeDataRow(m.body)), ...(e ? { error: `${decodeError(e.body).code} ${decodeError(e.body).message}` } : col.end !== 'ok' ? { error: 'connection ' + col.end } : {}) };
}
const err = (e: any) => (e instanceof MyError ? `${e.code} ${e.message.slice(0, 160)}` : String(e?.message ?? e).slice(0, 160));

// ---------- PostgreSQL ----------
for (const unit of ['pg17', 'pg19']) {
  const r = await startUnit(unit, 'default');
  const conn = () => PgConn.connect({ host: '127.0.0.1', port: r.def.dbPort, user: 'postgres', password: '', database: 'fs17', appName: 'fs17-probe' });
  const A = await conn(), B = await conn();
  await pgq(A, 'BEGIN'); await pgq(A, "INSERT INTO fs17_data VALUES ('p-a','x',1)");
  const xa = (await pgq(A, 'SELECT pg_current_xact_id()::text')).rows[0]![0]!;
  const during = (await pgq(B, `SELECT pg_xact_status('${xa}'::xid8)`)).rows[0]![0];
  await pgq(A, 'COMMIT');
  const afterCommit = (await pgq(B, `SELECT pg_xact_status('${xa}'::xid8)`)).rows[0]![0];
  await pgq(A, 'BEGIN'); await pgq(A, "INSERT INTO fs17_data VALUES ('p-b','x',1)");
  const xb = (await pgq(A, 'SELECT pg_current_xact_id()::text')).rows[0]![0]!;
  await pgq(A, 'ROLLBACK');
  const afterRollback = (await pgq(B, `SELECT pg_xact_status('${xb}'::xid8)`)).rows[0]![0];
  add('pg-status-lifecycle', r, 'pg_xact_status of one transaction seen from another connection: while open, after COMMIT, after ROLLBACK', { xidCaptured: xa, during, afterCommit, afterRollback });
  const future = await pgq(B, `SELECT pg_xact_status('${Number(xa) + 1000000}'::xid8)`);
  add('pg-status-future-id', r, 'pg_xact_status of an id that was never assigned (in the future)', future);
  const noXidAssigned = await pgq(B, 'BEGIN; SELECT pg_current_xact_id_if_assigned(); COMMIT');
  add('pg-xid-lazy', r, 'a read-only transaction has no id until something asks: pg_current_xact_id_if_assigned()', noXidAssigned.rows);
  // an unprivileged role can run the lookup
  await cliSql(r, "CREATE ROLE lookup_only LOGIN; GRANT CONNECT ON DATABASE fs17 TO lookup_only;");
  const L = await PgConn.connect({ host: '127.0.0.1', port: r.def.dbPort, user: 'lookup_only', password: '', database: 'fs17', appName: 'fs17-probe' });
  add('pg-status-unprivileged', r, 'pg_xact_status as a role with CONNECT only', await pgq(L, `SELECT pg_xact_status('${xa}'::xid8)`));
  L.close();
  // crash recovery: one committed, one still open, hard kill, restart
  await pgq(A, 'BEGIN'); await pgq(A, "INSERT INTO fs17_data VALUES ('p-c','x',1)");
  const xc = (await pgq(A, 'SELECT pg_current_xact_id()::text')).rows[0]![0]!;
  await pgq(B, 'BEGIN'); await pgq(B, "INSERT INTO fs17_data VALUES ('p-d','x',1)");
  const xd = (await pgq(B, 'SELECT pg_current_xact_id()::text')).rows[0]![0]!;
  await pgq(A, 'COMMIT');
  A.destroy(); B.destroy();
  await sh('docker', ['kill', r.name]); await sh('docker', ['start', r.name]);
  for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await cliSql(r, 'select 1;')).trim() === '1') break; } catch { /* starting */ } }
  const after = async (x: string) => (await cliSql(r, `select coalesce(pg_xact_status('${x}'::xid8), 'NULL');`)).trim();
  add('pg-status-after-crash', r, 'docker kill (SIGKILL) then restart: status of a transaction committed before the kill and of one still open at the kill', { committedBefore: await after(xc), openAtKill: await after(xd), earlierCommitted: await after(xa), earlierRolledBack: await after(xb) });
  add('pg-xid-epoch', r, 'xid8 carries the epoch: 64 bit, textual form is a plain integer', { example: xa, xidCastDropsEpoch: (await cliSql(r, "select pg_current_xact_id()::text, pg_current_xact_id()::xid::text;")).trim() });
  add('pg-settings', r, 'settings that bear on the lookup', Object.fromEntries(await Promise.all(['max_prepared_transactions', 'synchronous_commit', 'track_commit_timestamp', 'autovacuum_freeze_max_age', 'vacuum_freeze_min_age'].map(async (k) => [k, (await cliSql(r, `show ${k};`)).trim()]))));
  await stopUnit(r);
}

// ---------- MySQL family ----------
for (const unit of ['mysql84', 'mysql97', 'mariadb1011', 'mariadb118']) {
  for (const profile of ['default', 'gtid'] as Profile[]) {
    const r = await startUnit(unit, profile);
    const isMysql = r.def.engine === 'mysql';
    const my = (user = 'app') => MyConn.connect({ host: '127.0.0.1', port: r.def.dbPort, user });
    const track = isMysql ? 'SET SESSION session_track_gtids = OWN_GTID' : "SET SESSION session_track_system_variables = 'last_gtid'";
    // 1. which statement's OK packet carries a GTID
    {
      const c = await my();
      const seen: { sql: string; gtids: string[]; vars: string[] }[] = [];
      for (const sql of [track, 'START TRANSACTION', "INSERT INTO fs17.data VALUES ('q1','x',1)", "INSERT INTO fs17.marker VALUES ('q1')", 'COMMIT', "INSERT INTO fs17.data VALUES ('q2','x',2)"]) {
        try { const x = await c.query(sql); seen.push({ sql: sql.slice(0, 50), gtids: x.ok?.gtids ?? [], vars: (x.ok?.vars ?? []).map(([k, v]) => `${k}=${v}`) }); } catch (e) { seen.push({ sql, gtids: [], vars: ['ERR ' + err(e)] }); }
      }
      add('ok-packet-gtid', r, 'which statement\'s OK packet carries a GTID (tracker switched on first)', seen);
      c.close();
    }
    // 2. the old connection id is in the greeting, no statement needed
    { const c = await my(); const viaStmt = (await c.query('SELECT CONNECTION_ID()')).rows[0]![0]; add('connection-id-in-greeting', r, 'connection id from the server greeting equals CONNECTION_ID()', { greeting: c.connectionId, statement: viaStmt }); c.close(); }
    // 3. KILL by an account without CONNECTION_ADMIN, on another account's thread
    {
      await cliSql(r, "CREATE USER IF NOT EXISTS 'other'@'%'; GRANT ALL ON fs17.* TO 'other'@'%';");
      const victim = await my(); const killer = await my('other');
      let res: string; try { await killer.query(`KILL CONNECTION ${victim.connectionId}`); res = 'killed'; } catch (e) { res = err(e); }
      add('kill-other-account', r, 'KILL CONNECTION of another account\'s thread by an account with only schema grants', res);
      victim.destroy(); killer.close();
      const v2 = await my(); const k2 = await my(); let res2: string; try { await k2.query(`KILL CONNECTION ${v2.connectionId}`); res2 = 'killed'; } catch (e) { res2 = err(e); }
      add('kill-same-account', r, 'KILL CONNECTION of the same account\'s thread', res2); v2.destroy(); k2.close();
    }
    // 4. client-assigned GTID (MySQL)
    if (isMysql) {
      const g = 'aaaaaaaa-0000-0000-0000-0000000000f1';
      const plain = await my('other'); let res: string; try { await plain.query(`SET @@SESSION.GTID_NEXT = '${g}:1'`); res = 'allowed'; } catch (e) { res = err(e); }
      add('gtid-next-privilege', r, 'SET GTID_NEXT by an account with schema grants only', res); plain.close();
      if (profile === 'gtid') {
        const c = await my(); const o = await my();
        await c.query(`SET @@SESSION.GTID_NEXT = '${g}:1'`); await c.query('START TRANSACTION'); await c.query("INSERT INTO fs17.data VALUES ('g1','x',1)");
        const owned = (await o.query('SELECT @@GLOBAL.gtid_owned')).rows[0]![0];
        await c.query('COMMIT');
        const after = (await o.query(`SELECT @@GLOBAL.gtid_owned, GTID_SUBSET('${g}:1', @@GLOBAL.gtid_executed)`)).rows[0];
        add('gtid-next-lifecycle', r, 'client-assigned GTID seen from another connection: owned while the transaction is open, executed after COMMIT', { ownedWhileOpen: owned, afterCommit: after });
        await c.query(`SET @@SESSION.GTID_NEXT = '${g}:1'`); await c.query('START TRANSACTION'); await c.query("INSERT INTO fs17.data VALUES ('g2-dup','x',1)"); const dupCommit = await c.query('COMMIT');
        const row = (await o.query("SELECT COUNT(*) FROM fs17.data WHERE run_id = 'g2-dup'")).rows[0]![0];
        add('gtid-next-duplicate', r, 'a second transaction with an already executed GTID: does it error, and is its row written', { commitOk: !!dupCommit.ok, rowWritten: row });
        // in-progress status when the connection dies while owning the GTID
        await c.query(`SET @@SESSION.GTID_NEXT = '${g}:2'`); await c.query('START TRANSACTION'); await c.query("INSERT INTO fs17.data VALUES ('g3','x',1)"); c.destroy();
        await sleep(200);
        add('gtid-next-after-disconnect', r, 'GTID owned by a connection that died before COMMIT', (await o.query(`SELECT @@GLOBAL.gtid_owned, GTID_SUBSET('${g}:2', @@GLOBAL.gtid_executed)`)).rows[0]);
        o.close();
      }
    }
    // 5. MariaDB: domain id and sequence number set by the client, and what @@gtid_binlog_pos can answer
    if (!isMysql && profile === 'gtid') {
      const res: any = {};
      const c = await my();
      for (const sql of ['SET @@SESSION.gtid_domain_id = 9001', 'SET @@SESSION.gtid_seq_no = 7']) { try { await c.query(sql); res[sql] = 'allowed'; } catch (e) { res[sql] = err(e); } }
      c.close();
      // semantics, as root (the account needs SUPER or BINLOG REPLAY for these variables)
      const pos = async () => (await cliSql(r, 'select @@global.gtid_binlog_pos;')).trim();
      res.gtid_strict_mode = (await cliSql(r, 'select @@global.gtid_strict_mode;')).trim();
      res.posBefore = await pos();
      await cliSql(r, "SET @@SESSION.gtid_domain_id = 9001; SET @@SESSION.gtid_seq_no = 7; START TRANSACTION; INSERT INTO fs17.data VALUES ('m1','x',1); COMMIT;");
      res.posAfterSeq7 = await pos();
      try { await cliSql(r, "SET @@SESSION.gtid_domain_id = 9001; SET @@SESSION.gtid_seq_no = 5; START TRANSACTION; INSERT INTO fs17.data VALUES ('m2','x',2); COMMIT;"); res.lowerSeq5Commit = 'allowed'; } catch (e) { res.lowerSeq5Commit = err(e); }
      res.posAfterSeq5 = await pos();
      await cliSql(r, "SET @@SESSION.gtid_domain_id = 9101; START TRANSACTION; INSERT INTO fs17.data VALUES ('md1','x',1); COMMIT; SET @@SESSION.gtid_domain_id = 9102; START TRANSACTION; INSERT INTO fs17.data VALUES ('md2','x',1); COMMIT; SET @@SESSION.gtid_domain_id = 9103; START TRANSACTION; INSERT INTO fs17.data VALUES ('md3','x',1); COMMIT;");
      res.posAfterThreeMoreDomains = await pos();
      add('mariadb-gtid-position', r, 'MariaDB: client-set domain id and sequence number (privilege), and what @@gtid_binlog_pos can answer: it holds the last position per domain, not a set of executed GTIDs', res);
    }
    // 6. settings
    add('settings', r, 'server settings of the unit', r.settings);
    await stopUnit(r);
  }
}
writeFileSync(path.join(ROOT, 'results/probes.json'), JSON.stringify({ rulesSha256: rulesSha256(), probes }, null, 1) + '\n');
console.log('probes written:', probes.length);
process.exit(0);
