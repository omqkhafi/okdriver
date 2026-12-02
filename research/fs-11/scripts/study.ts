// Runs the readers against one prepared unit (work/state/<unit>.json, container still running).
//   clean:     one uncut pass through the recording proxy: the field evidence (results/fields/<unit>.json)
//   immediate: resume runs with cuts, the consumer acknowledges every commit at once
//   batched3:  the consumer acknowledges every third commit
//   fault:*:   the three planted faults, same cuts and checks (newest server of each engine only)
// Usage: bun scripts/study.ts <unit> [modes, comma separated; default all]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, rules, rulesSha256 } from '../lib/servers.ts';
import { CutProxy, type CutClass, type Plan } from '../lib/proxy.ts';
import { compareStream, groupDeliveries, type Delivery } from '../lib/canon.ts';
import { checkFields } from '../lib/fields.ts';
import type { TxnC } from '../lib/oracle.ts';
import type { CommonEvent, Fault, Position, Reader } from '../lib/types.ts';
import { PgOutputReader } from '../readers/pgoutput.ts';
import { MySqlReader } from '../readers/mysql.ts';
import { MariaDbReader } from '../readers/mariadb.ts';

const unit = process.argv[2]!;
const state = JSON.parse(readFileSync(path.join(ROOT, 'work', 'state', `${unit}.json`), 'utf8'));
const R = rules();
if (state.rulesSha256 !== rulesSha256()) throw new Error('state was prepared under another rules.json');
const engine: 'postgres' | 'mysql' | 'mariadb' = state.engine;
const oracle: TxnC[] = state.txns;
const lastId = oracle.at(-1)!.id;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const mulberry32 = (a: number) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

let slotCounter = Number(process.env.SLOT_BASE ?? 0);
const startFor = (slot: number): Position => {
  if (engine === 'postgres') return { engine: 'postgres', lsn: state.initial.slots[`fs11_r${slot}`] };
  if (engine === 'mysql') return { engine: 'mysql', file: state.initial.file, offset: state.initial.offset, gtidSet: state.initial.gtidSet };
  return { engine: 'mariadb', file: state.initial.file, offset: state.initial.offset, gtid: state.initial.gtid };
};
function makeReader(port: number, slot: number, fault?: Fault): Reader {
  const o = { host: '127.0.0.1', port, slot: `fs11_r${slot}`, publication: 'fs11pub', serverId: 7000 + slot, fault, heartbeatMs: 400 };
  return engine === 'postgres' ? new PgOutputReader(o) : engine === 'mysql' ? new MySqlReader(o) : new MariaDbReader(o);
}

interface RunOut { cuts: number; byObserved: Record<string, number>; byPlanned: Record<string, number>; conns: number; errors: Record<string, number>; slotRetries: number; counts: ReturnType<typeof compareStream>; finished: boolean; heartbeats: number; ms: number; deliveries: Delivery[]; wireHeartbeats: number; lastFlushAcks: number; unfinishedReason?: string }

async function runOnce(mode: string, runIdx: number, cutsPlanned: number, policy: 'immediate' | 'batched3', fault?: Fault): Promise<RunOut> {
  const t0 = performance.now();
  const slot = slotCounter++;
  if (slot >= 48) throw new Error('out of prepared slots');
  const proxy = new CutProxy(state.port, engine);
  const port = await proxy.listen();
  const reader = makeReader(port, slot, fault);
  const rnd = mulberry32(R.seed + runIdx * 7919 + mode.length * 31 + slot);
  const classes: CutClass[] = ['before-commit', 'mid-txn', 'after-commit', 'random'];
  let ci = Math.floor(rnd() * 4);
  const nextPlan = (): Plan => {
    const cls = classes[ci++ % 4]!;
    return { cls, commits: Math.floor(rnd() * 3), extra: cls === 'mid-txn' ? Math.floor(rnd() * 4) : cls === 'random' ? 1 + Math.floor(rnd() * 40) : 0 };
  };
  const deliveries: Delivery[] = [];
  let conn = 0; let acked = startFor(slot); let pending = 0; let finished = false; let lastActivity = performance.now();
  const errors: Record<string, number> = {}; let slotRetries = 0; let consecutiveErr = 0;
  const sink = (events: CommonEvent[]) => {
    deliveries.push({ conn, events }); lastActivity = performance.now();
    for (const e of events) if (e.kind === 'commit') {
      pending++;
      if (policy === 'immediate' || pending >= 3) { acked = e.resume; reader.ack(acked); pending = 0; }
      if (e.txn.id === lastId) finished = true;
    }
  };
  const maxConns = cutsPlanned + 80;
  let reason: string | undefined;
  for (conn = 0; conn < maxConns && !finished; conn++) {
    proxy.arm(conn < cutsPlanned ? nextPlan() : null);
    lastActivity = performance.now();
    const p = reader.run(acked, sink);
    let done = false;
    const watchdog = (async () => { while (!done) { await sleep(40); if (finished) { await sleep(60); break; } if (performance.now() - lastActivity > 3000) { reason = 'idle'; break; } } reader.stop(); })();
    const end = await p; done = true; await watchdog;
    slotRetries = (reader as any).slotActiveRetries ?? 0;
    if (end.how === 'error') { const k = (end.error ?? '').replace(/\d+/g, 'N').slice(0, 90); errors[k] = (errors[k] ?? 0) + 1; consecutiveErr++; if (consecutiveErr >= 12) { reason = 'errors'; break; } await sleep(20); }
    else consecutiveErr = 0;
    if (reason === 'idle' && !finished && conn >= cutsPlanned) break;
    reason = undefined;
  }
  void sleep;
  const counts = compareStream(oracle, deliveries);
  const cutTraces = proxy.traces.filter((t) => t.cut);
  const byObserved: Record<string, number> = {}; const byPlanned: Record<string, number> = {};
  for (const t of cutTraces) { byObserved[t.cut!.observed] = (byObserved[t.cut!.observed] ?? 0) + 1; byPlanned[t.cut!.planned] = (byPlanned[t.cut!.planned] ?? 0) + 1; }
  const wireHeartbeats = proxy.traces.reduce((n, t) => n + t.heartbeatFrames, 0);
  const lastFlushAcks = proxy.traces.reduce((n, t) => n + t.acks, 0);
  const out: RunOut = { cuts: cutTraces.length, byObserved, byPlanned, conns: proxy.traces.length, errors, slotRetries, counts, finished, heartbeats: groupDeliveries(deliveries).heartbeats, ms: Math.round(performance.now() - t0), deliveries, wireHeartbeats, lastFlushAcks, ...(finished ? {} : { unfinishedReason: reason ?? 'maxConns' }) };
  reader.stop(); proxy.close();
  return out;
}

const want = (process.argv[3] ?? 'clean,immediate,batched3,fault').split(',');
const newest = ['pg19', 'mysql97', 'mariadb118'].includes(unit) || process.env.FAULTS_ON === '1';
mkdirSync(path.join(ROOT, 'results', 'fields'), { recursive: true });
mkdirSync(path.join(ROOT, 'results', 'runs'), { recursive: true });
const summary: Record<string, any> = { unit, engine, rulesSha256: rulesSha256(), modes: {} };

if (want.includes('clean')) {
  // one uncut pass; frozen proxy so that heartbeat events and heartbeat frames are counted over the same set
  const proxy = new CutProxy(state.port, engine); const port = await proxy.listen();
  const slot = slotCounter++;
  const reader = makeReader(port, slot);
  const deliveries: Delivery[] = []; let finished = false; let acked = startFor(slot);
  const sink = (events: CommonEvent[]) => { deliveries.push({ conn: 0, events }); for (const e of events) if (e.kind === 'commit') { acked = e.resume; reader.ack(acked); if (e.txn.id === lastId) finished = true; } };
  proxy.arm(null);
  const p = reader.run(acked, sink);
  const t0 = performance.now();
  while (!finished && performance.now() - t0 < 20000) await sleep(50);
  await sleep(2600); // let heartbeats arrive: the source is idle now
  proxy.freeze(); await sleep(250);
  const wire = proxy.traces.reduce((n, t) => n + t.heartbeatFrames, 0);
  reader.stop(); await p; proxy.close();
  const extKeys: Record<string, string[]> = {};
  for (const d of deliveries) for (const e of d.events) { const set = new Set(extKeys[e.kind] ?? []); for (const k of Object.keys(e.ext)) set.add(k); extKeys[e.kind] = [...set].sort(); }
  const res = checkFields(engine, oracle, deliveries, state.catalogA, state.catalogB, wire);
  const g = groupDeliveries(deliveries);
  const out = { unit, engine, rulesSha256: rulesSha256(), alignment: res.alignment, completeGroups: g.groups.filter((x) => x.complete).length, oracleTxns: oracle.length, heartbeatEvents: g.heartbeats, wireHeartbeatFrames: wire, relationEvents: g.relations, readerCounts: (reader as any).counts, intent: res.intent, extKeys, fields: res.fields };
  writeFileSync(path.join(ROOT, 'results', 'fields', `${unit}.json`), JSON.stringify(out, null, 1) + '\n');
  console.log(unit, 'clean:', out.alignment, out.completeGroups, '/', out.oracleTxns, Object.entries(res.fields).map(([k, v]) => `${k}=${v.mismatch}/${v.checked}`).join(' '));
}

async function resumeMode(mode: string, policy: 'immediate' | 'batched3', fault: Fault | undefined, minCuts: number, maxRuns: number, cutsPerRun: number) {
  const agg: any = { policy, fault: fault ?? null, runs: 0, cuts: 0, byObserved: {}, byPlanned: {}, conns: 0, errors: {}, slotRetries: 0, lost: 0, duplicate: 0, partial: 0, corrupt: 0, order: 0, rolledBackLeak: 0, unfinishedRuns: 0, perRun: [] as number[][], ms: 0 };
  for (let i = 0; i < maxRuns && agg.cuts < minCuts; i++) {
    const r = await runOnce(mode, i, cutsPerRun, policy, fault);
    agg.runs++; agg.cuts += r.cuts; agg.conns += r.conns; agg.slotRetries += r.slotRetries; agg.ms += r.ms;
    for (const k of Object.keys(r.byObserved)) agg.byObserved[k] = (agg.byObserved[k] ?? 0) + r.byObserved[k]!;
    for (const k of Object.keys(r.byPlanned)) agg.byPlanned[k] = (agg.byPlanned[k] ?? 0) + r.byPlanned[k]!;
    for (const k of Object.keys(r.errors)) agg.errors[k] = (agg.errors[k] ?? 0) + r.errors[k]!;
    for (const k of ['lost', 'duplicate', 'partial', 'corrupt', 'order', 'rolledBackLeak'] as const) agg[k] += r.counts[k];
    if (!r.finished) agg.unfinishedRuns++;
    agg.perRun.push([r.cuts, r.counts.lost, r.counts.duplicate, r.counts.partial, r.counts.corrupt, r.counts.order, r.counts.rolledBackLeak]);
    process.stdout.write(`  ${mode} run ${i}: cuts ${r.cuts} conns ${r.conns} lost ${r.counts.lost} dup ${r.counts.duplicate} partial ${r.counts.partial} corrupt ${r.counts.corrupt} order ${r.counts.order} ${r.finished ? '' : '(unfinished: ' + r.unfinishedReason + ') '}${Object.keys(r.errors).length ? JSON.stringify(r.errors).slice(0, 120) : ''}\n`);
  }
  summary.modes[mode] = agg;
  console.log(unit, mode, `cuts ${agg.cuts} runs ${agg.runs} lost ${agg.lost} dup ${agg.duplicate} partial ${agg.partial} corrupt ${agg.corrupt} order ${agg.order} leak ${agg.rolledBackLeak} observed ${JSON.stringify(agg.byObserved)}`);
}

const RR = R.resumeRule.runs;
if (want.includes('immediate')) await resumeMode('immediate', 'immediate', undefined, R.resumeRule.minCutsPerServer + 20, RR.immediateRunsPerServer + 12, RR.cutsPerRunTarget);
if (want.includes('batched3')) await resumeMode('batched3', 'batched3', undefined, 120, RR.batched3RunsPerServer + 6, RR.cutsPerRunTarget);
if (want.includes('fault') && newest) {
  for (const f of ['drop-first-after-reconnect', 'early-deliver', 'plain-offset'] as Fault[]) await resumeMode(`fault:${f}`, 'immediate', f, 60, 4, 60); // enough planned cuts to reach past the binlog rotation
}
if (Object.keys(summary.modes).length) writeFileSync(path.join(ROOT, 'results', 'runs', `${unit}.json`), JSON.stringify(summary, null, 1) + '\n');
