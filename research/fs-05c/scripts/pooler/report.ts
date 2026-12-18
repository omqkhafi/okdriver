// Copied from research/fs-05b; FS-05c adds the per-config verdict table (every frozen check of FS-05b, per config) and attributes mid-run closes to the config running.
// Step 3 evidence from the pooler's side -> results/pooler.json and results/pooler.md. Inputs (ignored, in work/): the raw lines of plans s3 and s3q, the 250 ms samples of
// PgBouncer's admin console taken while they ran, and PgBouncer's log. Checks of rules.json "poolerMisbehaviour":
//   1. delivery defects and did-not-finish runs (from results/runs.jsonl, correctness gate in every run);
//   2. a client error or unexpected disconnect in the pooler log: a "closing because: client disconnect..." within 1 s of the end of a run is the harness closing its connections
//      with statements still in flight (the run's own teardown) and is classified as such; any other one is listed;
//   3. more server connections than the configured pool size (samples);
//   4. the pooler's own query count against the statements the harness sent and received (plan s3q, stats_period = 1): results delivered <= pooler queries <= statements sent.
// bun scripts/pooler/report.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadLines } from '../real/driver.ts';
import { RAW, cellId } from '../real/run-real.ts';

const ROOT = new URL('../../', import.meta.url).pathname;
const POOL_SIZE = 2;
const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);
const samples = (f: string) => read(f).map((l) => JSON.parse(l)).filter((s) => !s.error);
const sampleErrors = (f: string) => read(f).map((l) => JSON.parse(l)).filter((s) => s.error).length;
const runsOf = (plan: string) => [...loadLines(RAW + `${plan}.jsonl`).values()].flat().map((r: any) => ({ r, key: `${cellId(r.spec.cell)} ${r.spec.config}`, t0: r.epoch[0] as number, t1: r.epoch[1] as number }));

const prev = existsSync(ROOT + 'results/pooler.json') ? JSON.parse(readFileSync(ROOT + 'results/pooler.json', 'utf8')) : {};
const out: any = { poolSize: POOL_SIZE, s3: {}, logs: {}, queryCount: [] };
// the raw samples are in work/ (ignored): a section whose input is no longer there keeps what the committed results/pooler.json had
// 1+3: per (cell, config, load point): the largest wait the pooler reported in each run (median and maximum over the runs), server connections, clients waiting
const median = (x: number[]) => { const v = [...x].sort((p, q) => p - q); const m = v.length >> 1; return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2; };
function perCell(plan: string, file: string) {
  if (!existsSync(file)) return prev[plan === 's3' ? 's3' : 's3x'] ?? {};
  const sm = samples(file);
  const per: Record<string, any> = {};
  for (const { r, key, t0, t1 } of runsOf(plan)) {
    const k = `${key} ${r.spec.load.kind === 'closed' ? 'closed2048' : 'open' + r.spec.load.frac}`;
    const e = (per[k] ??= { runs: 0, finished: 0, serverConnsMax: 0, clWaitingMax: 0, defects: 0, maxwaitPerRunMs: [] as number[], p999PerRunMs: [] as number[] });
    e.runs++; if (r.ok) { e.finished++; e.defects += Object.values(r.defects as Record<string, number>).reduce((a, b) => a + b, 0); e.p999PerRunMs.push(+r.fastP999.toFixed(1)); }
    let mw = 0;
    for (const s of sm) if (s.t >= t0 && s.t <= t1) { e.serverConnsMax = Math.max(e.serverConnsMax, s.sv_active + s.sv_idle + s.sv_used + s.sv_login); e.clWaitingMax = Math.max(e.clWaitingMax, s.cl_waiting); mw = Math.max(mw, s.maxwait * 1000 + s.maxwait_us / 1000); }
    e.maxwaitPerRunMs.push(Math.round(mw));
  }
  for (const e of Object.values(per)) { e.maxwaitMedianMs = median(e.maxwaitPerRunMs); e.maxwaitMaxMs = Math.max(...e.maxwaitPerRunMs); e.p999MedianMs = median(e.p999PerRunMs); }
  return per;
}
out.s3 = perCell('s3', ROOT + 'work/pooler-watch-s3.jsonl');
out.s3x = perCell('s3x', ROOT + 'work/pooler-watch-s3x.jsonl');
out.samplerErrors = sampleErrors(ROOT + 'work/pooler-watch-s3.jsonl'); out.samples = samples(ROOT + 'work/pooler-watch-s3.jsonl').length;
// 2: the log of the s3 plan, and of the s3x plan (post hoc attribution; the container's full log is work/pgbouncer-s3x.log)
function logCheck(plan: string, file: string) {
  const ends = runsOf(plan).map((x) => x.t1);
  const starts = Math.min(...runsOf(plan).map((x) => x.t0)) - 1000, stops = Math.max(...ends) + 5000;
  const ts = (l: string) => Date.parse(l.slice(0, 23).replace(' ', 'T') + 'Z');
  const lines = read(file).filter((l) => { const t = ts(l); return Number.isNaN(t) || (t >= starts && t <= stops); }); // only the plan's own window
  const byLevel: Record<string, number> = {}; let closes = 0, atEnd = 0; const other: string[] = []; const midRun: string[] = []; const midByConfig: Record<string, number> = {}; let opens = 0;
  for (const l of lines) {
    const m = / (LOG|WARNING|ERROR|FATAL|NOISE) /.exec(l); const level = m?.[1] ?? '?'; byLevel[level] = (byLevel[level] ?? 0) + 1;
    if (level !== 'LOG') { if (other.length < 20) other.push(l); continue; }
    if (l.includes('new connection to server')) opens++;
    if (l.includes('closing because')) { closes++; const t = ts(l); if (ends.some((e) => Math.abs(t - e) <= 1000)) atEnd++; else { const t2 = ts(l); const run = runsOf(plan).find((x) => t2 >= x.t0 && t2 <= x.t1); const who = run ? `${run.r.spec.config}` : 'between runs'; midByConfig[who] = (midByConfig[who] ?? 0) + 1; if (midRun.length < 20) midRun.push(l.replace(/S-0x[0-9a-f]+: /, '') + ` [${who}]`); } }
  }
  return { lines: lines.length, byLevel, serverConnectionsClosed: closes, closedWithinOneSecondOfARunEnd: atEnd, closedMidRun: closes - atEnd, midRunByConfig: midByConfig, midRunExamples: midRun, serverConnectionsOpened: opens, nonLogLines: other };
}
out.logs = logCheck('s3', ROOT + 'work/pgbouncer-s3.log');
out.logsS3x = existsSync(ROOT + 'work/pgbouncer-s3x.log') ? logCheck('s3x', ROOT + 'work/pgbouncer-s3x.log') : prev.logsS3x;

// 4: counts (s3q). PgBouncer's own counters are kept as an observation; the check uses PostgreSQL's commit counter.
{
  const f = ROOT + 'work/pooler-watch-s3q.jsonl';
  const sm = samples(f);
  let sent = 0, delivered = 0;
  for (const { r, key, t0, t1 } of runsOf('s3q')) {
    if (!r.ok) { out.queryCount.push({ run: key, ok: false }); continue; }
    const before = [...sm].reverse().find((s) => s.t < t0 - 500), after = sm.find((s) => s.t > t1 + 1500);
    sent += r.trace.syncs; delivered += r.trace.zs;
    out.queryCount.push({ run: `${key} #${r.spec.run}`, sent: r.trace.syncs, delivered: r.trace.zs, inFlightAtEnd: r.trace.syncs - r.trace.zs, poolerQueryCounter: before && after ? after.query - before.query : null, poolerXactCounter: before && after ? after.xact - before.xact : null });
  }
  if (!existsSync(f)) { out.queryCount = prev.queryCount ?? []; out.serverCount = prev.serverCount; }
  const q = existsSync(f) && existsSync(ROOT + 'work/qcount.json') ? JSON.parse(readFileSync(ROOT + 'work/qcount.json', 'utf8')) : null;
  if (q) { const commits = q.after - q.before; out.serverCount = { sent, delivered, postgresCommits: commits, slack: 10, ok: commits >= delivered && commits <= sent + 10 }; }
}
// per config: the frozen checks of FS-05b (rules.json poolerMisbehaviour, with FS-05b's amendment: PostgreSQL's commit counter in place of PgBouncer's query counter)
{
  const cfgs = [...new Set(Object.keys(out.s3).map((k) => k.split(' ')[1]!))];
  out.perConfig = Object.fromEntries(cfgs.map((cfg) => {
    const es = Object.entries(out.s3).filter(([k]) => k.split(' ')[1] === cfg).map(([, e]) => e as any);
    const lw = es.flatMap((e) => e.maxwaitPerRunMs as number[]);
    return [cfg, { runs: es.reduce((a, e) => a + e.runs, 0), finished: es.reduce((a, e) => a + e.finished, 0), deliveryDefects: es.reduce((a, e) => a + e.defects, 0), serverConnectionsMax: Math.max(...es.map((e) => e.serverConnsMax)), midRunServerConnectionCloses: out.logs.midRunByConfig?.[cfg] ?? 0, longestClientQueueWaitMs: { medianOfRuns: median(lw), max: Math.max(...lw) } }];
  }));
  out.logErrors = { nonLogLines: out.logs.nonLogLines.length, samplerErrors: out.samplerErrors };
}
writeFileSync(ROOT + 'results/pooler.json', JSON.stringify(out, null, 1) + '\n');
const md = ['# PgBouncer 1.26.1 checks (generated by scripts/pooler/report.ts)', '', `pool size ${POOL_SIZE}, transaction mode; ${out.samples} samples of the admin console during plan s3 (${out.samplerErrors} sampler errors)`, '',
  '| cell, config, load point | runs | finished | defects | server connections, max seen | clients waiting, max | longest wait per run (median / max, ms) | p99.9 of fast statements (median of runs, ms) |', '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ...Object.entries({ ...out.s3, ...out.s3x }).map(([k, e]: [string, any]) => `| ${k} | ${e.runs} | ${e.finished} | ${e.defects} | ${e.serverConnsMax} | ${e.clWaitingMax} | ${e.maxwaitMedianMs} / ${e.maxwaitMaxMs} | ${e.p999MedianMs} |`), '',
  'per config, the frozen checks of FS-05b (defects and did-not-finish from the harness; server connections from the 250 ms samples; mid-run closes and non-LOG lines from the pooler log; the commit-counter check below):', '', '| config | runs | finished | delivery defects | server connections, max | mid-run server-connection closes | longest client queue wait, median of runs / max (ms) |', '| --- | --- | --- | --- | --- | --- | --- |',
  ...Object.entries(out.perConfig ?? {}).map(([k, e]: [string, any]) => `| ${k} | ${e.runs} | ${e.finished} | ${e.deliveryDefects} | ${e.serverConnectionsMax} | ${e.midRunServerConnectionCloses} | ${e.longestClientQueueWaitMs.medianOfRuns} / ${e.longestClientQueueWaitMs.max} |`), '',
  `log: ${out.logs.lines} lines, by level ${JSON.stringify(out.logs.byLevel)}; ${out.logs.serverConnectionsClosed} server connections closed, ${out.logs.closedWithinOneSecondOfARunEnd} within 1 s of a run end (the harness closing 8 client connections with statements in flight), ${out.logs.closedMidRun} mid-run; opened ${out.logs.serverConnectionsOpened}`, '',
  `s3x window: ${out.logsS3x?.lines} log lines, by level ${JSON.stringify(out.logsS3x?.byLevel)}; ${out.logsS3x?.serverConnectionsClosed} server connections closed, ${out.logsS3x?.closedMidRun} mid-run; non-LOG lines: ${out.logsS3x?.nonLogLines?.length ?? '?'}`, '',
  `mid-run closes: ${out.logs.midRunExamples.length ? '\n' + out.logs.midRunExamples.map((x: string) => '    ' + x).join('\n') : 'none'}`, `non-LOG lines: ${out.logs.nonLogLines.length ? '\n' + out.logs.nonLogLines.map((x: string) => '    ' + x).join('\n') : 'none'}`, '',
  'count check (plan s3q, closed loop, 2048 callers, through the proxy): per run, and PostgreSQL\'s commit counter over the whole plan', '', '| run | statements sent | results delivered | in flight at the end | PgBouncer query counter | PgBouncer xact counter |', '| --- | --- | --- | --- | --- | --- |',
  ...out.queryCount.map((x: any) => `| ${x.run} | ${x.sent ?? '-'} | ${x.delivered ?? '-'} | ${x.inFlightAtEnd ?? '-'} | ${x.poolerQueryCounter ?? '-'} | ${x.poolerXactCounter ?? '-'} |`), '',
  out.serverCount ? `PostgreSQL commits over the plan: ${out.serverCount.postgresCommits}; results delivered ${out.serverCount.delivered} <= commits <= statements sent ${out.serverCount.sent} (+ ${out.serverCount.slack}): **${out.serverCount.ok}**` : 'no PostgreSQL count', ''];
writeFileSync(ROOT + 'results/pooler.md', md.join('\n'));
console.log(md.join('\n'));
