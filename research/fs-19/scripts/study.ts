// One step of the study: bun scripts/study.ts <target> <cell> [--smoke]
// Cells: reach, sweep, cross, tx, pipeline, freeze, cost. Parameters come from protocol.json; results go to
// results/<target>.<cell>.json (work/smoke/ with --smoke, which scales every count down and is not a recorded run).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PgConn, nowMs } from './lib/client.ts';
import { RESULTS, ROOT, WORK } from './lib/paths.ts';
import { sendCancel, stmt, beginAnd, fenceBytes, outcomeOf, hit, roundTrip, until, VARIANTS, type Variant, type CancelResult, type Outcome } from './lib/cancel.ts';
import { tally, percentiles, rng, type Trial } from './lib/tally.ts';
import { bringUp, isDirect, sh, TARGETS, type TargetId, type Up } from './targets.ts';
import { checkFreeze } from './freeze.ts';

const [targetArg, cell] = process.argv.slice(2);
const smoke = process.argv.includes('--smoke');
/** `--variant=F1` runs one variant of a cell, so that a step stays under the protocol's cap; the file name carries it. */
const only = process.argv.find((a) => a.startsWith('--variant='))?.slice(10) as Variant | undefined;
const chosen = only ? VARIANTS.filter((v) => v === only) : VARIANTS;
const id = targetArg as TargetId;
if (!TARGETS.includes(id) || !cell) { console.error(`usage: bun scripts/study.ts <${TARGETS.join('|')}> <reach|sweep|cross|crossshort|tx|pipeline|freeze|cost> [--smoke]`); process.exit(2); }
const P = JSON.parse(readFileSync(ROOT + 'protocol.json', 'utf8'));
const freeze = smoke ? null : checkFreeze();
const scale = (n: number) => (smoke ? Math.max(2, Math.ceil(n / 50)) : n);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const random = rng(P.seed);
const NEXT = `select pg_sleep(${P.nextSeconds})`;
const sqlFor = (d: number) => (d === 0 ? 'select 1' : `select pg_sleep(${d / 1000})`);

let up: Up;
const examples: unknown[] = [];
const workers = () => (isDirect(id) ? P.workers.direct : P.workers.pooled) as number;

/** A statement connection that is replaced when it is lost. */
class Session {
  c!: PgConn;
  lost = 0;
  static async open(): Promise<Session> { const s = new Session(); s.c = await PgConn.connect(up.conn); return s; }
  async replace(): Promise<void> { this.lost++; this.c.destroy(); this.c = await PgConn.connect(up.conn); }
  cancel(): Promise<CancelResult> { return sendCancel(up.conn.host, up.conn.port, this.c.backendPid, this.c.secretKey); }
  close(): void { this.c.close(); }
}

/** Every cancel the run has sent has been delivered and answered, so no stray signal crosses into the next trial. */
async function settle(): Promise<void> {
  const end = nowMs() + 2000;
  if (!isDirect(id)) await sleep(P.settleMs);
  while (up.cancelHop.pendingCancels > 0 && nowMs() < end) await sleep(1);
}

interface Shape {
  v: Variant;
  sql: (tag: string) => string;
  offsetMs: number;
  tx?: 'one-sync' | 'two-syncs';
  /** The next statement is written together with the target (ADR 058 pipelining): nothing can hold it back. */
  pipelined?: boolean;
}
interface Done extends Trial { statuses?: string[]; targetCodes?: string[] }

async function trial(s: Session, sh_: Shape, tag: string): Promise<Done> {
  const c = s.c;
  const z0 = c.zSeen;
  const t0 = nowMs();
  const cancelsBefore = up.cancelHop.cancels.length;
  const first = sh_.tx ? beginAnd(sh_.sql(tag), sh_.tx === 'two-syncs') : stmt(sh_.sql(tag));
  const firstSyncs = sh_.tx === 'two-syncs' ? 2 : 1;
  c.write(first);
  if (sh_.pipelined) c.write(stmt(NEXT));
  const targetP = c.collect(firstSyncs, 8000);
  await until(t0 + sh_.offsetMs);
  let cancelP: Promise<CancelResult> | null = null;
  let cancelSentAt = 0;
  if (c.zSeen - z0 < firstSyncs) { cancelSentAt = nowMs(); cancelP = s.cancel(); }
  const target: Outcome = outcomeOf(await targetP);
  const events: [string, number, string][] = [['target Z', target.zAt - t0, `${target.codes.join(',') || 'ok'} status=${target.status}`]];
  if (cancelP) events.push(['cancel sent', cancelSentAt - t0, '']);
  const out: Done = { sent: cancelP !== null, targetCodes: target.codes, statuses: [target.status] };
  const later: Outcome[] = [];
  let fence: Outcome | null = null;
  const step = async (name: string, bytes: Uint8Array): Promise<Outcome> => {
    const at = nowMs() - t0;
    const o = await roundTrip(s.c, bytes);
    events.push([`${name} sent`, at, ''], [`${name} Z`, o.zAt - t0, `${o.codes.join(',') || 'ok'} status=${o.status}`]);
    out.statuses!.push(o.status);
    return o;
  };
  if (sh_.pipelined) {
    later.push(outcomeOf(await c.collect(1, 8000)));
    events.push(['pipelined next Z', later[0]!.zAt - t0, later[0]!.codes.join(',') || 'ok']);
  } else if (cancelP) {
    if (sh_.v !== 'F0') { const r = await cancelP; events.push(['cancel socket closed', r.closedAt - t0, r.ok ? '' : r.reason!]); }
    const f = fenceBytes(sh_.v);
    if (f) fence = await step('fence', f);
    out.addedMs = nowMs() - target.zAt;
    later.push(await step('next', stmt(NEXT)));
    later.push(await step('sentinel', stmt(NEXT)));
  }
  if (cancelP) {
    const r = await cancelP;
    out.cancelClosed = r.ok;
    out.cancelMs = r.closedAt - r.sentAt;
    if (sh_.v === 'F0') events.push(['cancel socket closed', r.closedAt - t0, r.ok ? '' : r.reason!]);
    await settle();
  }
  if (sh_.tx) later.push(await step('ROLLBACK', stmt('ROLLBACK')));
  const stray = s.c.pending().filter((m) => m.type === 'E').length;
  out.onTarget = hit(target);
  out.late = later.some(hit) || stray > 0;
  out.absorbed = fence !== null && hit(fence);
  // A 57014 on the target of a trial that sent no cancel would be a cancel from an earlier trial.
  if (!cancelP && hit(target)) { out.sent = true; out.late = true; out.onTarget = false; }
  out.connLost = [target, fence, ...later].some((o) => o !== null && o.end !== 'ok');
  if ((out.late || out.absorbed || out.connLost) && examples.length < P.examplesPerRun) {
    const hop = up.cancelHop.cancels.slice(cancelsBefore).map((e) => ({
      received: e.receivedAt - t0, forwarded: e.forwardedAt && e.forwardedAt - t0,
      senderClosed: e.senderClosedAt && e.senderClosedAt - t0, serverClosed: e.serverClosedAt && e.serverClosedAt - t0,
    }));
    events.sort((a, b) => a[1] - b[1]);
    examples.push({ variant: sh_.v, sql: sh_.sql(tag), tx: sh_.tx, pipelined: sh_.pipelined, offsetMs: sh_.offsetMs, cancelDelayMs: up.cancelHop.cancelDelayMs, events: events.map(([what, at, info]) => `${at.toFixed(2)} ${what}${info ? ' ' + info : ''}`), cancelHop: hop });
  }
  if (out.connLost) await s.replace();
  return out;
}

/** Median send-to-ReadyForQuery of the target without any cancel. */
async function medianRt(s: Session, sql: string, tx?: Shape['tx']): Promise<number> {
  const xs: number[] = [];
  for (let i = 0; i < scale(30); i++) {
    const t0 = nowMs();
    const o = await roundTrip(s.c, tx ? beginAnd(sql, tx === 'two-syncs') : stmt(sql), tx === 'two-syncs' ? 2 : 1);
    xs.push(o.zAt - t0);
    if (tx) await roundTrip(s.c, stmt('ROLLBACK'));
  }
  return percentiles(xs)!.p50;
}

/** Offset of the cancel after the send: uniform in the window in which a cancel lands around the statement's end. */
const offsetAround = (rt: number) => Math.max(0, rt - P.offsetBeforeMs) + random() * (rt + P.offsetAfterMs - Math.max(0, rt - P.offsetBeforeMs));

async function spread(n: number, sessions: Session[], f: (s: Session, i: number) => Promise<Done>): Promise<Done[]> {
  const out: Done[] = [];
  let next = 0;
  await Promise.all(sessions.map(async (s) => { while (next < n) { const i = next++; out.push(await f(s, i)); } }));
  return out;
}
const open = async (n: number) => { const xs: Session[] = []; for (let i = 0; i < n; i++) xs.push(await Session.open()); return xs; };

const rows: Record<string, unknown>[] = [];
const emit = (key: Record<string, unknown>, trials: Done[], extra: Record<string, unknown> = {}) => {
  const row = { ...key, ...tally(trials), ...extra };
  rows.push(row);
  console.log(JSON.stringify(row));
};

const cells: Record<string, () => Promise<void>> = {
  async reach() {
    const [s] = await open(1);
    const trials: Done[] = [];
    const ms: number[] = [];
    for (let i = 0; i < scale(P.reach.n); i++) {
      const t0 = nowMs();
      s!.c.write(stmt('select pg_sleep(0.5)'));
      const p = s!.c.collect(1, 8000);
      await until(t0 + P.reach.atMs);
      const sentAt = nowMs();
      const r = s!.cancel();
      const o = outcomeOf(await p);
      const c = await r;
      if (hit(o)) ms.push(o.zAt - sentAt);
      await settle();
      const after = await roundTrip(s!.c, stmt(NEXT));
      trials.push({ sent: true, onTarget: hit(o), late: hit(after), cancelClosed: c.ok, cancelMs: c.closedAt - c.sentAt });
    }
    emit({ cell: 'reach' }, trials, { cancelToErrorMs: percentiles(ms) });
    s!.close();
  },

  async sweep() {
    const sessions = await open(workers());
    for (const delay of P.cancelDelaysMs as number[]) {
      for (const d of P.durationsMs as number[]) {
        up.cancelHop.cancelDelayMs = 0;
        const rt = await medianRt(sessions[0]!, sqlFor(d));
        up.cancelHop.cancelDelayMs = delay;
        for (const v of chosen) {
          const n = scale(delay === 0 ? P.sweep.natural : P.sweep.delayed);
          emit({ cell: 'sweep', variant: v, cancelDelayMs: delay, durationMs: d }, await spread(n, sessions, (s) => trial(s, { v, sql: () => sqlFor(d), offsetMs: offsetAround(rt) }, '')), { medianRtMs: rt });
        }
      }
    }
    sessions.forEach((s) => s.close());
  },

  /** Another client on the same pooled backend (pool size 1): does a cancel of A reach B? */
  async cross() {
    const [a, b] = await open(2);
    for (const delay of P.cancelDelaysMs as number[]) {
      for (const v of chosen) {
        let stop = false, bStatements = 0, bHits = 0, bLost = 0;
        up.cancelHop.cancelDelayMs = delay;
        const other = (async () => {
          while (!stop) {
            const o = await roundTrip(b!.c, stmt(`select pg_sleep(${P.cross.otherSeconds})`));
            bStatements++;
            if (hit(o)) bHits++;
            if (o.end !== 'ok') { bLost++; await b!.replace(); }
          }
        })();
        const d = P.cross.durationMs as number;
        const rt = await medianRt(a!, sqlFor(d));
        const n = scale(delay === 0 ? P.cross.natural : P.cross.delayed);
        const trials = await spread(n, [a!], (s) => trial(s, { v, sql: () => sqlFor(d), offsetMs: offsetAround(rt) }, ''));
        stop = true;
        await other;
        emit({ cell: 'cross', variant: v, cancelDelayMs: delay, durationMs: d }, trials, { medianRtMs: rt, otherStatements: bStatements, otherClientHits: bHits, otherLost: bLost });
      }
    }
    a!.close(); b!.close();
  },

  /**
   * POST HOC, outside the frozen rule's cells: the `cross` cell sent few cancels, because the canceled client queued behind a
   * 20 ms statement and the drawn offset often fell after its answer. Here the other client runs 2 ms statements and the
   * canceled statement takes 10 ms, so most trials send one. Parameters are fixed here, not in protocol.json.
   */
  async crossshort() {
    const [a, b] = await open(2);
    for (const delay of [0, 5, 20]) {
      for (const v of VARIANTS) {
        let stop = false, bStatements = 0, bHits = 0, bLost = 0;
        up.cancelHop.cancelDelayMs = delay;
        const other = (async () => {
          while (!stop) {
            const o = await roundTrip(b!.c, stmt('select pg_sleep(0.002)'));
            bStatements++;
            if (hit(o)) bHits++;
            if (o.end !== 'ok') { bLost++; await b!.replace(); }
          }
        })();
        const rt = await medianRt(a!, sqlFor(10));
        const trials = await spread(scale(delay === 0 ? 500 : 150), [a!], (s) => trial(s, { v, sql: () => sqlFor(10), offsetMs: offsetAround(rt) }, ''));
        stop = true;
        await other;
        emit({ cell: 'crossshort', variant: v, cancelDelayMs: delay, durationMs: 10 }, trials, { medianRtMs: rt, otherStatements: bStatements, otherClientHits: bHits, otherLost: bLost });
      }
    }
    a!.close(); b!.close();
  },

  /** BEGIN and the statement in one flight, the statement an insert, so a statement that ran outside the transaction shows. */
  async tx() {
    const sessions = await open(workers());
    let k = 0;
    for (const shape of ['one-sync', 'two-syncs'] as const) {
      for (const delay of P.cancelDelaysMs as number[]) {
        for (const v of chosen) {
          for (const d of P.tx.durationsMs as number[]) {
            const tag = `tx${k++}`;
            const sql = (t: string) => `insert into fs19_t select '${t}' from pg_sleep(${d / 1000})`;
            up.cancelHop.cancelDelayMs = 0;
            const rt = await medianRt(sessions[0]!, sql(`${tag}-rt`), shape);
            up.cancelHop.cancelDelayMs = delay;
            const n = scale(P.tx.n);
            // Half the offsets cover the whole flight (cancels that hit the target), half the end of it.
            const trials = await spread(n, sessions, (s, i) => trial(s, { v, sql, tx: shape, offsetMs: i % 2 ? offsetAround(rt) : random() * rt }, `${tag}-${i}`));
            const sent = trials.filter((t) => t.sent);
            const states: Record<string, number> = {};
            for (const t of sent) {
              const key = `${t.onTarget ? 'target 57014' : 'target ok'}: ${t.statuses!.join('>')}`;
              states[key] = (states[key] ?? 0) + 1;
            }
            emit({ cell: 'tx', shape, variant: v, cancelDelayMs: delay, durationMs: d }, trials, { statuses: states, rowsPersisted: await up.count(`${tag}-%`) });
          }
        }
      }
    }
    sessions.forEach((s) => s.close());
  },

  /** The boundary of the design: the next statement is already on the wire when the cancel is sent. */
  async pipeline() {
    const sessions = await open(workers());
    for (const delay of P.cancelDelaysMs as number[]) {
      for (const d of P.pipeline.durationsMs as number[]) {
        up.cancelHop.cancelDelayMs = 0;
        const rt = await medianRt(sessions[0]!, sqlFor(d));
        up.cancelHop.cancelDelayMs = delay;
        const trials = await spread(scale(P.pipeline.n), sessions, (s) => trial(s, { v: 'F1', sql: () => sqlFor(d), pipelined: true, offsetMs: offsetAround(rt) }, ''));
        emit({ cell: 'pipeline', cancelDelayMs: delay, durationMs: d }, trials, { medianRtMs: rt });
      }
    }
    sessions.forEach((s) => s.close());
  },

  /** Direct only: the backend process is stopped, so the signal is pending while bytes arrive. */
  async freeze() {
    if (!isDirect(id)) throw new Error('freeze is a direct-only cell');
    const signal = (sig: 'STOP' | 'CONT', pid: number) => sh(`docker exec fs19-${up.pg} bash -c 'kill -${sig} ${pid}'`);
    const [s] = await open(1);
    const pid = s!.c.backendPid;
    for (const sub of ['before-target', 'after-target'] as const) {
      for (const v of VARIANTS.filter((x) => x !== 'F0')) {
        const trials: Done[] = [];
        for (let i = 0; i < scale(P.freeze.n); i++) {
          const c = s!.c;
          let cancel: CancelResult, target: Outcome;
          const f = fenceBytes(v);
          let fence: Outcome | null = null;
          if (sub === 'before-target') {
            signal('STOP', pid);
            c.write(stmt('select pg_sleep(0.05)'));
            const p = c.collect(1, 8000);
            cancel = await s!.cancel();
            signal('CONT', pid);
            target = outcomeOf(await p);
            if (f) fence = await roundTrip(c, f);
          } else {
            c.sock.pause(); // the client has not read the target's answer, so for it the target is in flight
            c.write(stmt('select 1'));
            await sleep(30);
            signal('STOP', pid);
            cancel = await s!.cancel();
            c.sock.resume();
            target = outcomeOf(await c.collect(1, 8000));
            if (f) c.write(f);
            else c.write(stmt(NEXT));
            await sleep(10);
            signal('CONT', pid);
            if (f) fence = outcomeOf(await c.collect(1, 8000));
          }
          // In the after-target case without a fence, the next statement was written while the backend was stopped.
          const next = sub === 'after-target' && !f ? outcomeOf(await c.collect(1, 8000)) : await roundTrip(c, stmt(NEXT));
          const sentinel = await roundTrip(c, stmt(NEXT));
          await settle();
          trials.push({ sent: true, onTarget: hit(target), late: hit(next) || hit(sentinel), absorbed: fence !== null && hit(fence), cancelClosed: cancel.ok, connLost: [target, next, sentinel].some((o) => o.end !== 'ok') });
        }
        emit({ cell: 'freeze', sub, variant: v }, trials);
      }
    }
    s!.close();
  },

  /** Latency per cancel over a 20 ms round trip on the client's link. */
  async cost() {
    const [s] = await open(1);
    up.clientHop.delayMs = P.cost.oneWayMs;
    for (const point of ['mid', 'end'] as const) {
      const d = P.cost.durationMs as number;
      const rt = await medianRt(s!, sqlFor(d));
      for (const v of VARIANTS) {
        const fromCall: number[] = [];
        const trials: Done[] = [];
        for (let i = 0; i < scale(P.cost.n); i++) {
          const offsetMs = point === 'mid' ? P.cost.midMs : offsetAround(rt);
          const t = await trial(s!, { v, sql: () => sqlFor(d), offsetMs }, '');
          trials.push(t);
        }
        for (const t of trials) if (t.sent && t.addedMs !== undefined) fromCall.push(t.addedMs);
        emit({ cell: 'cost', point, variant: v, rttMs: 2 * P.cost.oneWayMs }, trials, { medianRtMs: rt });
      }
    }
    s!.close();
  },
};

up = await bringUp(id);
const startedAt = new Date().toISOString();
try {
  if (!cells[cell]) throw new Error(`unknown cell ${cell}`);
  await cells[cell]!();
} finally {
  const dir = smoke ? WORK + 'smoke/' : RESULTS;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}${id}.${cell}${only ? '.' + only : ''}.json`, JSON.stringify({ target: id, cell, serverVersion: up.serverVersion, startedAt, finishedAt: new Date().toISOString(), protocolSha256: freeze?.protocolSha256 ?? null, rulesSha256: freeze?.rulesSha256 ?? null, rows, examples }, null, 1) + '\n');
  await up.down();
}
process.exit(0);
