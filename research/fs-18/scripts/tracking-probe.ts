// Where is the OK packet's session-state tracking enough, and where not? One mechanism at a time on a fresh connection: what the
// server reported in the OK packets against what the server says afterwards. Usage: bun scripts/tracking-probe.ts <server-id>
import { RULES_SHA, SERVERS, Session, waitForServers, writeJson } from './lib.ts';
import { parseSysVars, TRACK_LIST } from '../interp/state.ts';
import { connect } from '../wire/connect.ts';
import { PW } from './lib.ts';

const server = SERVERS.find((s) => s.id === process.argv[2])!;
await waitForServers([server]);
const admin = await Session.open(server, { multi: true });
await admin.rawQuery('DROP DATABASE IF EXISTS fs18probe'); await admin.rawQuery('CREATE DATABASE fs18probe'); await admin.rawQuery('USE fs18probe');
const procs: Record<string, string> = {
  p_mode_nbe: "SET SESSION sql_mode='NO_BACKSLASH_ESCAPES'",
  p_names_gbk: 'SET NAMES gbk',
  p_err_names: "SET NAMES sjis; SELECT 1; SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='boom'",
  p_track_off: "SET SESSION session_track_system_variables=''",
};
for (const [n, b] of Object.entries(procs)) await admin.rawQuery(`CREATE PROCEDURE ${n}() BEGIN ${b}; END`);

const show = (m: Map<string, string>) => Object.fromEntries([...m].filter(([k]) => ['sql_mode', 'character_set_client', 'character_set_connection'].includes(k)));
async function mechanism(name: string, steps: string[], opts: { start?: string[]; reset?: boolean } = {}) {
  const s = await Session.open(server, { multi: true, track: true });
  await s.rawQuery('USE fs18probe');
  for (const st of opts.start ?? []) await s.rawQuery(st);
  const before = await s.readState();
  const reported: Record<string, string>[] = [];
  const errors: number[] = [];
  for (const st of steps) {
    const r = await s.conn.queryAllBytes(Buffer.from(st));
    reported.push(show(parseSysVars(s.conn.sessionLog.splice(0))));
    for (const x of r) if (x.kind === 'err') errors.push(x.errno);
  }
  if (opts.reset) { await s.conn.resetConnection(); reported.push(show(parseSysVars(s.conn.sessionLog.splice(0)))); }
  const after = await s.readState();
  const trackList = String((await s.rawRows('SELECT @@session.session_track_system_variables'))[0]![0]);
  await s.close();
  return { name, steps: opts.reset ? [...steps, '(COM_RESET_CONNECTION)'] : steps, before, reportedPerStep: reported, errors, after, trackListAfter: trackList };
}

const out: any = { rulesSha256: RULES_SHA, server: server.id, version: admin.conn.greeting.serverVersion, trackList: TRACK_LIST };
// what the server tracks by default and what its handshake OK carries
{
  const s = await Session.open(server, { multi: false });
  out.defaultTrackList = String((await s.rawRows('SELECT @@session.session_track_system_variables'))[0]![0]);
  out.handshakeOkEntries = Object.fromEntries([...parseSysVars(s.conn.handshakeOk?.sessionState ?? [])]);
  await s.rawQuery("SET sql_mode='NO_BACKSLASH_ESCAPES'");
  const before = s.conn.sessionLog.length;
  const r = await s.conn.queryAllBytes(Buffer.from("SET sql_mode='ANSI_QUOTES'"));
  out.setSqlModeWithDefaultTracking = { entries: Object.fromEntries([...parseSysVars(s.conn.sessionLog.splice(0))]), beforeLen: before, kind: r[0]!.kind };
  await s.close();
}
out.mechanisms = [
  await mechanism('SET sql_mode', ["SET sql_mode='NO_BACKSLASH_ESCAPES'"]),
  await mechanism('SET sql_mode=ANSI (composite)', ["SET sql_mode='ANSI'"]),
  await mechanism('SET NAMES', ['SET NAMES gbk']),
  await mechanism('SET character_set_client only', ['SET character_set_client = big5']),
  await mechanism('stored procedure sets sql_mode', ['CALL p_mode_nbe()']),
  await mechanism('stored procedure runs SET NAMES', ['CALL p_names_gbk()']),
  await mechanism('stored procedure changes state, returns a row set, then fails', ['CALL p_err_names()']),
  await mechanism('stored procedure switches session_track_system_variables off, then the client changes sql_mode', ['CALL p_track_off()', "SET sql_mode='NO_BACKSLASH_ESCAPES'"]),
  await mechanism('PREPARE and EXECUTE of SET sql_mode', ["SET @d='SET SESSION sql_mode=''ANSI_QUOTES'''; PREPARE p FROM @d; EXECUTE p; DEALLOCATE PREPARE p"]),
  await mechanism('SET sql_mode with an invalid value (ERR packet)', ["SET sql_mode='BOGUS'"]),
  await mechanism('COM_RESET_CONNECTION after SET NAMES gbk and SET sql_mode', [], { start: ["SET NAMES gbk", "SET sql_mode='NO_BACKSLASH_ESCAPES'"], reset: true }),
];
// initial state: a non-SUPER user and init_connect
try {
  await admin.rawQuery("DROP USER IF EXISTS 'fs18u'@'%'");
  await admin.rawQuery("CREATE USER 'fs18u'@'%' IDENTIFIED BY 'fs18upw'");
  await admin.rawQuery('GRANT USAGE ON *.* TO fs18u@"%"');
  await admin.rawQuery("SET GLOBAL init_connect = 'SET SESSION sql_mode=''NO_BACKSLASH_ESCAPES,ANSI_QUOTES'', NAMES gbk'");
  const c = await connect({ host: '127.0.0.1', port: server.port, user: 'fs18u', password: 'fs18upw', charset: 45 });
  const r = (await c.rows('SELECT @@session.sql_mode, @@session.character_set_client'))[0]!.map(String);
  out.initConnect = { handshakeOkEntries: Object.fromEntries([...parseSysVars(c.handshakeOk?.sessionState ?? [])]), actualAfterConnect: { sqlMode: r[0], clientCharset: r[1] } };
  await c.close();
} catch (e: any) { out.initConnect = { notMeasured: String(e?.message ?? e) }; }
await admin.rawQuery("SET GLOBAL init_connect = ''");
await admin.rawQuery("DROP USER IF EXISTS 'fs18u'@'%'");
await admin.rawQuery('DROP DATABASE fs18probe');
writeJson(`results/tracking/${server.id}.json`, out);
console.log(`wrote results/tracking/${server.id}.json`);
await admin.close();
