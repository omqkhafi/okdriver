// FS-17 study runner: one (unit, profile, shape). Starts a fresh container, a CutProxy in front of it, runs
// cutsPerPointPerServer cuts at each cut point (interleaved, seeded), runs every lookup on fresh connections right after the cut,
// then settles the server, reads the truth, and writes results/runs/<unit>.<profile>.<shape>.tsv and results/units/<...>.json.
//   bun scripts/study.ts <unit> <profile> <shape> [--n <cuts per point>] [--smoke]
// --smoke writes to work/smoke/ and is never read by a report script.
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { CutProxy, type Point, type RunTrace } from './lib/proxy.ts';
import { PgConn } from './lib/pg/client.ts';
import { parse, bind, execute, sync, flushMsg, query, u8, decodeDataRow, readCString } from './lib/pg/wire.ts';
import { MyConn, MyError } from './lib/mysql.ts';
import { ROOT, rules, rulesSha256, startUnit, stopUnit, settle, readRows, sleep, type Running, type Profile } from './lib/servers.ts';

type Verdict = 'committed' | 'not-committed' | 'unknown';
const V: Record<Verdict, string> = { committed: 'C', 'not-committed': 'N', unknown: 'U' };

const [unitId, profileArg, shape] = process.argv.slice(2) as [string, Profile, string];
const argN = process.argv.indexOf('--n') >= 0 ? Number(process.argv[process.argv.indexOf('--n') + 1]) : null;
const smoke = process.argv.includes('--smoke');
// --sweep: supplementary stress outside the rule: only commit-late, lateMs 0..10, 2000 cuts, written to results/sweep/
const sweep = process.argv.includes('--sweep');
if (!unitId || !profileArg || !shape) throw new Error('usage: study.ts <unit> <profile> <shape> [--n N] [--smoke]');

const R = rules();
const sha = rulesSha256();
const N: number = argN ?? (sweep ? 2000 : R.cutsPerPointPerServer);
const POINTS: Point[] = sweep ? ['commit-late'] : R.cutPoints.map((p: any) => p.id);
const GTID_UUID = 'aaaaaaaa-0000-0000-0000-000000000017';

function mulberry32(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hashStr = (s: string) => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const rng = mulberry32(R.seed + hashStr(`${unitId}/${profileArg}/${shape}`));

interface RunOut {
  i: number; point: Point; lateMs: number; runId: string;
  idCaptured: boolean; ack: boolean; lookupStart: number;
  verdicts: Record<string, Verdict | '-'>;
  note: string;
}

const outDir = smoke ? path.join(ROOT, 'work/smoke') : sweep ? path.join(ROOT, 'results/sweep') : path.join(ROOT, 'results');
mkdirSync(path.join(outDir, 'runs'), { recursive: true }); mkdirSync(path.join(outDir, 'units'), { recursive: true });
mkdirSync(path.join(ROOT, 'work'), { recursive: true });
const rawLog = path.join(ROOT, 'work', `raw-${unitId}.${profileArg}.${shape}${sweep ? '.sweep' : ''}.jsonl`);
writeFileSync(rawLog, '');

const inbox = <T,>(p: Promise<T>, ms: number): Promise<T | 'timeout'> => Promise.race([p, new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), ms))]);

// ---------- PostgreSQL ----------
async function pgXactStatus(L: PgConn, xid: string | null): Promise<Verdict> {
  if (!xid || !/^[0-9]+$/.test(xid)) return 'unknown';
  const lk = R.lookups['postgres-xact-status'].retries;
  for (let a = 0; a < lk.attempts; a++) {
    L.write(query(`SELECT pg_xact_status('${xid}'::xid8)`));
    const col = await L.collect(1, 5000);
    if (col.msgs.some((m) => m.type === 'E') || col.end !== 'ok') return 'unknown';
    const row = col.msgs.find((m) => m.type === 'D');
    const val = row ? decodeDataRow(row.body)[0] ?? null : null;
    if (val === 'committed') return 'committed';
    if (val === 'aborted') return 'not-committed';
    if (val === 'in progress') { await sleep(lk.gapMs); continue; }
    return 'unknown'; // NULL: status no longer retained
  }
  return 'unknown';
}

let prevXid: string | null = null;
async function pgRun(proxy: CutProxy, r: Running, i: number, point: Point, lateMs: number): Promise<RunOut> {
  const runId = `${unitId}.${profileArg}.${shape}.${i}`;
  const tag = `t${Math.floor(rng() * 2 ** 32).toString(16)}`;
  const pipelined = shape === 'pipelined-flush';
  proxy.arm({ runId, point, lateMs, preCommit: pipelined ? 0 : 2, pipelined });
  const out: RunOut = { i, point, lateMs, runId, idCaptured: false, ack: false, lookupStart: 0, verdicts: {}, note: '' };
  let xid: string | null = null;
  let c: PgConn | null = null;
  try {
    c = await PgConn.connect({ host: '127.0.0.1', port: r.def.dbPort + 1000, user: 'postgres', password: '', database: 'fs17', appName: 'fs17-run' });
    const insert = parse('', 'INSERT INTO fs17_data (run_id, tag, n) VALUES ($1, $2, $3)');
    const capture = parse('', 'SELECT pg_current_xact_id()::text');
    let last;
    if (!pipelined) {
      c.write(query('BEGIN')); await c.collect(1, 5000);
      c.write(u8(insert, bind('', '', [runId, tag, String(i)]), execute('', 0), capture, bind('', ''), execute('', 0), sync()));
      const col = await c.collect(1, 5000);
      const d = col.msgs.find((m) => m.type === 'D'); if (d) xid = decodeDataRow(d.body)[0] ?? null;
      if (col.end === 'ok') { c.write(query('COMMIT')); last = await c.collect(1, 5000); }
      else { last = col; try { c.write(query('COMMIT')); last = await c.collect(1, 2000); } catch { /* connection already gone */ } }
    } else {
      c.write(u8(parse('', 'BEGIN'), bind('', ''), execute('', 0), insert, bind('', '', [runId, tag, String(i)]), execute('', 0), capture, bind('', ''), execute('', 0), flushMsg(),
        parse('', 'COMMIT'), bind('', ''), execute('', 0), sync()));
      last = await c.collect(1, 5000);
      const d = last.msgs.find((m) => m.type === 'D'); if (d) xid = decodeDataRow(d.body)[0] ?? null;
    }
    out.ack = last.msgs.some((m) => m.type === 'C' && readCString(m.body, 0)[0] === 'COMMIT') && last.end === 'ok';
  } catch (e: any) { out.note = 'run:' + String(e?.message ?? e).slice(0, 80); }
  finally { try { c?.destroy(); } catch { /* ignore */ } }
  out.idCaptured = xid !== null;

  out.lookupStart = performance.timeOrigin + performance.now();
  let L: PgConn | null = null;
  try { L = await PgConn.connect({ host: '127.0.0.1', port: r.def.dbPort + 2000, user: 'postgres', password: '', database: 'fs17', appName: 'fs17-lookup' }); } catch (e: any) { out.note += ' lookup-connect:' + String(e?.message ?? e).slice(0, 60); }
  out.verdicts['xact-status'] = L ? await pgXactStatus(L, xid) : 'unknown';
  out.verdicts['planted-always-committed'] = 'committed';
  out.verdicts['planted-other-xid'] = L ? await pgXactStatus(L, prevXid ?? '1') : 'unknown';
  L?.close();
  if (xid) prevXid = xid;
  return out;
}

// ---------- MySQL family ----------
async function myScalar(L: MyConn, sql: string): Promise<string | null> { const x = await L.query(sql); return x.rows[0]?.[0] ?? null; }
let prevToken = 'none-0';
async function myRun(proxy: CutProxy, r: Running, i: number, point: Point, lateMs: number): Promise<RunOut> {
  const runId = `${unitId}.${profileArg}.${shape}.${i}`;
  const tag = `t${Math.floor(rng() * 2 ** 32).toString(16)}`;
  const token = `m-${runId}`;
  const isMysql = r.def.engine === 'mysql';
  const gtidProfile = profileArg === 'gtid';
  const explicitGtid = isMysql && gtidProfile;
  const gtid = `${GTID_UUID}:${i + 1}`;
  const stmts: string[] = [];
  if (gtidProfile) stmts.push(isMysql ? 'SET SESSION session_track_gtids = OWN_GTID' : "SET SESSION session_track_system_variables = 'last_gtid'");
  if (explicitGtid) stmts.push(`SET @@SESSION.GTID_NEXT = '${gtid}'`);
  stmts.push('START TRANSACTION', `INSERT INTO fs17.data (run_id, tag, n) VALUES ('${runId}', '${tag}', ${i})`, `INSERT INTO fs17.marker (token) VALUES ('${token}')`);
  proxy.arm({ runId, point, lateMs, preCommit: stmts.length });
  const out: RunOut = { i, point, lateMs, runId, idCaptured: true, ack: false, lookupStart: 0, verdicts: {}, note: '' };
  let c: MyConn | null = null; let oldId = 0; let tracked: string[] = []; let trackedVars: [string, string][] = [];
  try {
    c = await MyConn.connect({ host: '127.0.0.1', port: r.def.dbPort + 1000, user: 'app' });
    oldId = c.connectionId;
    let fine = true;
    for (const s of stmts) { try { await c.query(s, 5000); } catch { fine = false; break; } }
    if (fine) { try { await c.query('COMMIT', 5000); out.ack = true; } catch { /* lost */ } }
    else { try { await c.query('COMMIT', 2000); out.ack = true; } catch { /* lost */ } }
    tracked = c.trackedGtids; trackedVars = c.trackedVars;
  } catch (e: any) { out.note = 'run:' + String(e?.message ?? e).slice(0, 80); }
  finally { try { c?.destroy(); } catch { /* ignore */ } }

  out.lookupStart = performance.timeOrigin + performance.now();
  let L: MyConn | null = null;
  try { L = await MyConn.connect({ host: '127.0.0.1', port: r.def.dbPort + 2000, user: 'app' }); } catch (e: any) { out.note += ' lookup-connect:' + String(e?.message ?? e).slice(0, 60); }
  const marker = async (t: string): Promise<Verdict> => { if (!L) return 'unknown'; try { return (await myScalar(L, `SELECT COUNT(*) FROM fs17.marker WHERE token = '${t}'`)) === '1' ? 'committed' : 'not-committed'; } catch { return 'unknown'; } };
  const fencedShape = shape === 'staged-fenced';
  out.verdicts['marker-naive'] = fencedShape ? '-' : await marker(token);
  out.verdicts['planted-always-committed'] = 'committed';
  out.verdicts['planted-other-marker'] = fencedShape ? '-' : await marker(prevToken);
  // gtid-ok-packet: only a GTID the client really received in an OK packet counts
  if (gtidProfile && L && !fencedShape) {
    let v: Verdict = 'unknown';
    try {
      if (isMysql && tracked.length) v = (await myScalar(L, `SELECT GTID_SUBSET('${tracked[tracked.length - 1]}', @@GLOBAL.gtid_executed)`)) === '1' ? 'committed' : 'unknown';
      else if (!isMysql && trackedVars.some(([k, val]) => k === 'last_gtid' && val.length > 0)) v = 'committed';
    } catch { v = 'unknown'; }
    out.verdicts['gtid-ok-packet'] = v;
  } else out.verdicts['gtid-ok-packet'] = '-';
  // gtid-next: owned first, then executed
  if (explicitGtid && L && !fencedShape) {
    const lk = R.lookups['mysql-gtid-next'].retries; let v: Verdict = 'unknown';
    try {
      for (let a = 0; a < lk.attempts; a++) {
        const owned = (await myScalar(L, 'SELECT @@GLOBAL.gtid_owned')) ?? '';
        const executed = await myScalar(L, `SELECT GTID_SUBSET('${gtid}', @@GLOBAL.gtid_executed)`);
        if (owned.includes(`${gtid}#`)) { await sleep(lk.gapMs); continue; }
        v = executed === '1' ? 'committed' : 'not-committed'; break;
      }
    } catch { v = 'unknown'; }
    out.verdicts['gtid-next'] = v;
  } else out.verdicts['gtid-next'] = '-';
  // marker-fenced: alone in its shape, because it kills the old connection
  if (!fencedShape) out.verdicts['marker-fenced'] = '-';
  else if (L) {
    let v: Verdict = 'unknown';
    try {
      if ((await myScalar(L, `SELECT COUNT(*) FROM fs17.marker WHERE token = '${token}'`)) === '1') v = 'committed';
      else {
        try { await L.query(`KILL CONNECTION ${oldId}`); } catch (e: any) { if (!(e instanceof MyError) || e.code !== 1094) throw e; }
        const t0 = performance.now(); let gone = false;
        while (performance.now() - t0 < 1000) {
          const rows = (await L.query('SHOW PROCESSLIST')).rows;
          if (!rows.some((row) => row[0] === String(oldId))) { gone = true; break; }
          await sleep(5);
        }
        if (gone) v = (await myScalar(L, `SELECT COUNT(*) FROM fs17.marker WHERE token = '${token}'`)) === '1' ? 'committed' : 'not-committed';
      }
    } catch { v = 'unknown'; }
    out.verdicts['marker-fenced'] = v;
  } else out.verdicts['marker-fenced'] = 'unknown';
  L?.close();
  prevToken = token;
  return out;
}

// ---------- driver ----------
const MECH: string[] = unitId.startsWith('pg')
  ? ['xact-status', 'planted-always-committed', 'planted-other-xid']
  : ['marker-naive', 'marker-fenced', 'gtid-ok-packet', 'gtid-next', 'planted-always-committed', 'planted-other-marker'];

const started = new Date().toISOString();
const running = await startUnit(unitId, profileArg);
const proxy = new CutProxy({ name: unitId, protocol: running.def.engine === 'postgres' ? 'pg' : 'mysql', faultPort: running.def.dbPort + 1000, cleanPort: running.def.dbPort + 2000, targetHost: '127.0.0.1', targetPort: running.def.dbPort });
await proxy.start();
console.log(`[${unitId}/${profileArg}/${shape}] up: ${running.version}; ${N} cuts x ${POINTS.length} points`);

const runs: RunOut[] = [];
const errors: string[] = [];
const t0 = performance.now();
for (let round = 0; round < N; round++) {
  const order = [...POINTS].sort(() => rng() - 0.5);
  for (const point of order) {
    const i = runs.length;
    const lateMs = point === 'commit-late' ? Math.floor(rng() * (sweep ? 11 : 61)) : 0;
    let o: RunOut;
    try { o = await (running.def.engine === 'postgres' ? pgRun(proxy, running, i, point, lateMs) : myRun(proxy, running, i, point, lateMs)); }
    catch (e: any) { errors.push(`run ${i}: ${String(e?.message ?? e).slice(0, 120)}`); o = { i, point, lateMs, runId: `${unitId}.${profileArg}.${shape}.${i}`, idCaptured: false, ack: false, lookupStart: 0, verdicts: Object.fromEntries(MECH.map((m) => [m, 'unknown' as const])), note: 'harness-error' }; }
    runs.push(o);
    appendFileSync(rawLog, JSON.stringify(o) + '\n');
  }
  if ((round + 1) % 50 === 0) console.log(`[${unitId}/${profileArg}/${shape}] ${round + 1}/${N} rounds, ${Math.round((performance.now() - t0) / 1000)} s`);
}
const loopMs = Math.round(performance.now() - t0);

// ---------- settle and truth ----------
const idle = await proxy.waitIdle(15000);
const st = await settle(running, 60000);
let rows: Set<string> | null = null;
try { rows = await readRows(running); } catch (e: any) { errors.push('truth read: ' + String(e?.message ?? e).slice(0, 120)); }
const finalTraces = new Map<string, RunTrace>(proxy.traces);
let conflicts = 0, invariant = 0; const truthBy = { both: 0, row: 0, trace: 0, conflict: 0 };
// Compact per-run format (the results folder is limited to 2 MB). One line per run, in run order (the line number is the run index):
//   point,lateMs,idCaptured+ack,truth+truthBy+trace,gapMs,verdicts
//   point: B before-commit, L commit-lost, T commit-late, D ok-dropped, K ok-delivered
//   truth C/N/?; truthBy b both, r row only, t trace only, x conflict, n none; trace C/N/U
//   verdicts: one letter per mechanism in the order of the header line (C committed, N not committed, U unknown, - not applicable)
const PCODE: Record<string, string> = { 'before-commit': 'B', 'commit-lost': 'L', 'commit-late': 'T', 'ok-dropped': 'D', 'ok-delivered': 'K' };
const BYCODE: Record<string, string> = { both: 'b', row: 'r', trace: 't', conflict: 'x', none: 'n' };
const lines = [`#fs17-runs v1 unit=${unitId} profile=${profileArg} shape=${shape} mechanisms=${MECH.join(',')}`, '#point,lateMs,idCaptured+ack,truth+truthBy+trace,gapMs,verdicts'];
const matrix: Record<string, Record<string, number>> = {};
for (const o of runs) {
  const tr = finalTraces.get(o.runId);
  const traceT: 'C' | 'N' | 'U' = !tr ? 'U' : tr.serverReply === 'ok' ? 'C' : tr.commitForwarded ? (tr.serverReply === 'error' ? 'N' : 'U') : 'N';
  const rowT: 'C' | 'N' | null = rows ? (rows.has(o.runId) ? 'C' : 'N') : null;
  let truth: 'C' | 'N' | '?'; let by: string;
  if (rowT && traceT !== 'U') { if (rowT === traceT) { truth = rowT; by = 'both'; truthBy.both++; } else { truth = rowT; by = 'conflict'; conflicts++; truthBy.conflict++; } }
  else if (rowT) { truth = rowT; by = 'row'; truthBy.row++; }
  else if (traceT !== 'U') { truth = traceT; by = 'trace'; truthBy.trace++; }
  else { truth = '?'; by = 'none'; }
  // invariants of the cut points (instrument sanity, not part of the rule)
  if ((o.point === 'ok-delivered') !== o.ack) invariant++;
  const gap = tr?.cutAt && o.lookupStart ? Math.round(o.lookupStart - tr.cutAt) : '';
  const vs = MECH.map((m) => (o.verdicts[m] === '-' || o.verdicts[m] === undefined ? '-' : V[o.verdicts[m] as Verdict])).join('');
  lines.push([PCODE[o.point], o.lateMs || '', `${o.idCaptured ? 1 : 0}${o.ack ? 1 : 0}`, `${truth}${BYCODE[by]}${traceT}`, gap, vs].join(','));
  MECH.forEach((m, k) => { const v = vs[k]!; if (v === '-') return; const key = `${o.point}|truth=${truth}`; (matrix[m] ??= {}); matrix[m][`${key}|${v}`] = (matrix[m][`${key}|${v}`] ?? 0) + 1; });
}
const base = `${unitId}.${profileArg}.${shape}`;
if (!sweep) writeFileSync(path.join(outDir, 'runs', `${base}.tsv`), lines.join('\n') + '\n');
const meta = {
  unit: unitId, profile: profileArg, shape, engine: running.def.engine, image: running.image, digest: running.digest, version: running.version, settings: running.settings,
  rulesSha256: sha, cutsPerPoint: N, points: POINTS, runs: runs.length, started, loopMs, proxyIdle: idle, settle: st, truthRead: rows !== null, rowsInTable: rows?.size ?? null,
  truthBy, conflicts, invariantViolations: invariant, sweep, matrixKey: 'mechanism -> point|truth=<C/N>|verdict -> count', matrix, harnessErrors: errors.length, errors: errors.slice(0, 10), smoke,
  notes: [],
};
writeFileSync(path.join(outDir, 'units', `${base}.json`), JSON.stringify(meta, null, 1) + '\n');
console.log(`[${base}] done: ${runs.length} runs in ${Math.round(loopMs / 1000)} s; truthBy ${JSON.stringify(truthBy)}; invariant violations ${invariant}; harness errors ${errors.length}`);
await proxy.stop();
await stopUnit(running);
process.exit(0);
