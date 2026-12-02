// Which oracle? Examines the two candidates the brief names (statement digests / statement events in performance_schema, the general
// log) on one server and writes what each one shows. Usage: bun scripts/oracle-probe.ts <server-id>
import { RULES_SHA, SERVERS, Session, waitForServers, writeJson } from './lib.ts';
import { normDigest } from './oracle.ts';

const server = SERVERS.find((s) => s.id === process.argv[2])!;
await waitForServers([server]);
const s = await Session.open(server, { multi: true });
const q = (sql: string) => s.rawQuery(sql);
await q('SET GLOBAL general_log = ON'); // off during the fuzz runs (it slows the servers); on here
await q('DROP DATABASE IF EXISTS fs18probe'); await q('CREATE DATABASE fs18probe'); await q('USE fs18probe');
await q('CREATE TABLE d1 (a TEXT, b TEXT)');
const tid = await s.threadIdOf();
const lastEvents = async (since: bigint) => (await s.rawRows(`/*FS18*/ SELECT event_id, event_name, digest_text, mysql_errno, sql_text, rows_affected FROM performance_schema.events_statements_history WHERE thread_id = ${tid} AND event_id > ${since} ORDER BY event_id`))
  .filter((r) => !String(r[4]).startsWith('/*FS18*/')).map((r) => ({ name: String(r[1]), digest: r[2] === null ? null : String(r[2]).trim(), errno: Number(r[3]), sql: r[4] === null ? null : String(r[4]).slice(0, 90) }));
const mark = async () => BigInt((await s.rawRows(`/*FS18*/ SELECT COALESCE(MAX(event_id),0) FROM performance_schema.events_statements_history WHERE thread_id = ${tid}`))[0]![0] as number);

// 1. how literals of every kind digest (non-list context), and the raw digest of each
const forms = ['1', '-5', 'NULL', "'a'", "X'61'", '1.5e0', '-1.5e0', "_utf8mb4 X'61'", "_binary X'61'", 'TRUE', '0x61', '12345678901234567890', "'a' 'b'", "N'a'", "b'101'", "DATE '2020-01-01'", '(1)', '1 OR 1=1', '1) OR (1=1'];
const digests: any[] = [];
for (const f of forms) {
  const m = await mark();
  await q(`SELECT a FROM d1 WHERE a = ${f} AND b = 2`);
  const e = (await lastEvents(m))[0];
  digests.push({ literal: f, event: e?.name, errno: e?.errno, raw: e?.digest, normalised: e ? normDigest(e.digest) : null });
}
// 2. list contexts collapse
const lists: any[] = [];
for (const sql of ["INSERT INTO d1 (a, b) VALUES (1, 2)", "INSERT INTO d1 (a, b) VALUES (1, 2), (3, 4)", "INSERT INTO d1 (a, b) VALUES (1, 2), (3, 4), (5, 6)", "SELECT 1 FROM d1 WHERE a IN (1)", "SELECT 1 FROM d1 WHERE a IN (1, 2)", "SELECT 1 FROM d1 WHERE a IN (1, 2, 3, 4)", "SELECT 1 FROM d1 WHERE a IN (1, 2, NOW())"]) {
  await q('BEGIN'); const m = await mark(); await q(sql); const e = (await lastEvents(m))[0]; await q('ROLLBACK');
  lists.push({ sql, digest: e?.digest });
}
// 3. multi-statement text: statement events versus general log rows
const m3 = await mark();
const t3 = "SELECT 1 FROM d1 WHERE a = 'x' /*M*/; SELECT 2 /*M*/; DROP TABLE IF EXISTS zz /*M*/";
await q(t3);
const multiEvents = await lastEvents(m3);
const gl = (await s.rawRows(`/*FS18*/ SELECT command_type, argument FROM mysql.general_log WHERE argument LIKE '%/*M*/%' AND argument NOT LIKE '%general_log%' AND argument NOT LIKE '%FS18%' ORDER BY event_time DESC LIMIT 6`)).map((r) => ({ type: String(r[0]), argument: String(r[1]) }));
// 4. parse error
const m4 = await mark(); const errRes = await q("SELECT a FROM d1 WHERE a = 'x' AND b = ");
const errEvents = await lastEvents(m4);
// 5. prepared path
const m5 = await mark();
const st = await s.conn.prepare('INSERT INTO d1 (a, b) VALUES (?, ?)'); await q('BEGIN'); await st.execute(['x', null]); await q('ROLLBACK'); await st.close();
const prepEvents = await lastEvents(m5);
const prepGl = (await s.rawRows(`/*FS18*/ SELECT command_type, argument FROM mysql.general_log WHERE command_type IN ('Prepare','Execute') ORDER BY event_time DESC LIMIT 2`)).map((r) => ({ type: String(r[0]), argument: String(r[1]) }));
// 6. server-side digest function
let fn: unknown;
const fr = await q("SELECT STATEMENT_DIGEST_TEXT('INSERT INTO d1 (a, b) VALUES (?, ?)')");
fn = fr[0]!.kind === 'err' ? { errno: (fr[0] as any).errno, message: (fr[0] as any).message.slice(0, 120) } : 'works';
const settings = (await s.rawRows('/*FS18*/ SELECT @@performance_schema_events_statements_history_size, @@performance_schema_max_digest_length, @@performance_schema_max_sql_text_length'))[0]!.map(String);
await q('DROP DATABASE fs18probe');
await q('SET GLOBAL general_log = OFF');
writeJson(`results/oracle/${server.id}.json`, {
  rulesSha256: RULES_SHA, server: server.id, version: s.conn.greeting.serverVersion, settings: { historySize: settings[0], maxDigestLength: settings[1], maxSqlTextLength: settings[2] },
  literalDigests: digests, listContexts: lists,
  multiStatement: { text: t3, statementEvents: multiEvents, generalLogRows: gl },
  parseError: { response: errRes.map((x: any) => x.kind + (x.errno ?? '')), events: errEvents },
  preparedPath: { events: prepEvents, generalLog: prepGl },
  statementDigestTextWithPlaceholder: fn,
});
console.log(`wrote results/oracle/${server.id}.json`);
await s.close();
