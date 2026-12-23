// One step of the study: bun scripts/study.ts <target> <cell> [--smoke] [--variant=F1]
// Parameters come from protocol.json; results go to results/<target>.<cell>[.<variant>].json (work/smoke/ with --smoke,
// which scales every count down and is not a recorded run). Adapted from research/fs-19/scripts/study.ts.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect, type Connection } from '../wire/connect.ts';
import { RESULTS, ROOT, WORK } from './lib/paths.ts';
import { answer, cancel, comQuery, hit, roundTrip, waits, ID_VARIANTS, VARIANTS, type Variant, type Outcome, type CancelResult } from './lib/kill.ts';
import { tally, percentiles, rng, type Trial } from './lib/tally.ts';
import { nowMs } from './lib/proxy.ts';
import { bringUp, sh, TARGETS, type Up } from './targets.ts';
import { checkFreeze } from './freeze.ts';
import { behaviour } from './behaviour.ts';

const [id, cell] = process.argv.slice(2) as [string, string];
const smoke = process.argv.includes('--smoke');
const only = process.argv.find((a) => a.startsWith('--variant='))?.slice(10) as Variant | undefined;
if (!TARGETS.includes(id) || !cell) { console.error(`usage: bun scripts/study.ts <${TARGETS.join('|')}> <cell> [--smoke] [--variant=F1]`); process.exit(2); }
const P = JSON.parse(readFileSync(ROOT + 'protocol.json', 'utf8'));
const freeze = smoke ? null : checkFreeze();
const scale = (n: number) => (smoke ? Math.max(3, Math.ceil(n / 50)) : n);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const random = rng(P.seed);
const NEXT = 'SELECT SUM(SLEEP(0.01)) FROM t3';
const sqlFor = (ms: number) => `SELECT SUM(SLEEP(${(ms / 3000).toFixed(6)})) FROM t3`;

let up: Up;
const examples: unknown[] = [];
const direct = () => up.kind === 'direct';
const variants = (): Variant[] => VARIANTS.filter((v) => (only ? v === only : true) && (!ID_VARIANTS.includes(v) || (direct() && up.server.family === 'mariadb')));

/** A statement connection and the connection that kills its statements; both are replaced when one is lost. */
class Session {
  c!: Connection; k!: Connection;
  static async open(): Promise<Session> { const s = new Session(); await s.fill(); return s; }
  private async fill(): Promise<void> {
    this.c = await connect(up.conn); this.k = await connect(up.conn);
    this.c.strictSeq = this.k.strictSeq = direct(); // ProxySQL does not renumber sequence ids (FS-07)
  }
  get tid(): number { return this.c.greeting.connectionId; }
  async replace(): Promise<void> { this.c.destroy(); this.k.destroy(); await this.fill(); }
  close(): void { this.c.destroy(); this.k.destroy(); }
}

/** Every kill has been delivered to the server and answered, so none crosses into the next trial. */
async function settle(): Promise<void> {
  if (up.hop.cancelDelayMs || !direct()) await sleep(up.hop.cancelDelayMs + (direct() ? 1 : 6));
  const end = nowMs() + 2000;
  while (up.hop.pending > 0 && nowMs() < end) await sleep(1);
}

interface Shape { v: Variant; ms: number; offsetMs: number; pipelined?: boolean }
let serial = 0;

async function trial(s: Session, sh: Shape): Promise<Trial> {
  const marker = `okd-${process.pid}-${serial++}`;
  const sql = `/*${marker}*/ ${sqlFor(sh.ms)}`;
  const c = s.c;
  const t0 = nowMs();
  let answered = false;
  if (sh.pipelined) await c.sendMany([{ payload: comQuery(sql), kind: 'query' }, { payload: comQuery(NEXT), kind: 'query' }]);
  else await c.send(comQuery(sql), 'query');
  const targetP = answer(c, true).then((o) => { answered = true; return o; });
  while (nowMs() < t0 + sh.offsetMs) await new Promise((r) => setImmediate(r));
  let cancelP: Promise<CancelResult> | null = null;
  if (!answered) cancelP = cancel(s.k, sh.v, s.tid, marker);
  const target: Outcome = await targetP;
  const events: [string, number, string][] = [['target answered', target.at - t0, target.kind]];
  const out: Trial = { sent: cancelP !== null, onTarget: hit(target) };
  const later: Outcome[] = [];
  let fence: Outcome | null = null;
  const step = async (name: string, q: string, sleepSum = true): Promise<Outcome> => {
    const at = nowMs() - t0;
    const o = await roundTrip(s.c, q, sleepSum);
    events.push([`${name} sent`, at, ''], [`${name} answered`, o.at - t0, o.kind]);
    return o;
  };
  if (sh.pipelined) {
    later.push(await answer(c, true));
    events.push(['pipelined next answered', later[0]!.at - t0, later[0]!.kind]);
  } else if (cancelP) {
    if (waits(sh.v)) { const r = await cancelP; events.push(['kill answered', r.doneAt - t0, r.errno ? String(r.errno) : 'ok']); }
    if (sh.v === 'F2') fence = await step('marker', 'DO 1', false);
    out.addedMs = nowMs() - target.at;
    later.push(await step('next', NEXT), await step('sentinel', NEXT));
  }
  if (cancelP) {
    const r = await cancelP;
    out.cancelClosed = r.ok;
    out.cancelMs = r.doneAt - r.sentAt;
    events.push(['kill sent', r.sentAt - t0, ''], ['kill done', r.doneAt - t0, r.issued ? (r.errno ? String(r.errno) : 'ok') : 'nothing to kill']);
    await settle();
  }
  out.late = later.some(hit);
  out.absorbed = fence !== null && hit(fence);
  // An interrupt on the target of a trial that sent no kill would be a kill from an earlier trial.
  if (!cancelP && hit(target)) { out.sent = true; out.late = true; out.onTarget = false; }
  out.connLost = [target, fence, ...later].some((o) => o !== null && o.kind === 'lost');
  if ((out.late || out.absorbed || out.connLost) && examples.length < P.examplesPerRun) {
    events.sort((a, b) => a[1] - b[1]);
    examples.push({ variant: sh.v, sql: sqlFor(sh.ms), pipelined: sh.pipelined, offsetMs: sh.offsetMs, cancelDelayMs: up.hop.cancelDelayMs, events: events.map(([what, at, info]) => `${at.toFixed(2)} ${what}${info ? ' ' + info : ''}`) });
  }
  if (out.connLost || [target, ...later].some((o) => o.kind === 'error')) await s.replace();
  return out;
}

async function medianRt(s: Session, ms: number): Promise<number> {
  const xs: number[] = [];
  for (let i = 0; i < scale(30); i++) { const t0 = nowMs(); const o = await roundTrip(s.c, sqlFor(ms), true); xs.push(o.at - t0); }
  return percentiles(xs)!.p50;
}
const offsetAround = (rt: number) => Math.max(0, rt - P.offsetBeforeMs) + random() * (rt + P.offsetAfterMs - Math.max(0, rt - P.offsetBeforeMs));

async function spread(n: number, sessions: Session[], f: (s: Session) => Promise<Trial>): Promise<Trial[]> {
  const out: Trial[] = [];
  let next = 0;
  await Promise.all(sessions.map(async (s) => { while (next < n) { next++; out.push(await f(s)); } }));
  return out;
}
const open = async (n: number) => { const xs: Session[] = []; for (let i = 0; i < n; i++) xs.push(await Session.open()); return xs; };
const workers = () => (direct() ? P.workers.direct : P.workers.proxied) as number;

const rows: Record<string, unknown>[] = [];
const emit = (row: Record<string, unknown>) => { rows.push(row); console.log(JSON.stringify(row)); };

const cells: Record<string, () => Promise<void>> = {
  async reach() {
    const [s] = await open(1);
    for (const v of variants()) {
      const trials: Trial[] = [], ms: number[] = [], answers: Record<string, number> = {};
      const seen = up.hop.killsSeen;
      for (let i = 0; i < scale(P.reach.n); i++) {
        const marker = `okd-reach-${v}-${i}`;
        const t0 = nowMs();
        await s!.c.send(comQuery(`/*${marker}*/ ${sqlFor(P.reach.durationMs)}`), 'query');
        const p = answer(s!.c, true);
        await sleep(P.reach.atMs);
        const sentAt = nowMs();
        const kp = v === 'F3' || v === 'F4' || v === 'F5' ? cancel(s!.k, v, s!.tid, marker) : cancel(s!.k, 'F1', s!.tid, marker);
        const o = await p; const k = await kp;
        await settle();
        const key = `${o.kind}${o.errno ? ' ' + o.errno : ''} / kill ${k.issued ? (k.errno ?? 'ok') : 'not issued'}`;
        answers[key] = (answers[key] ?? 0) + 1;
        if (hit(o)) ms.push(o.at - sentAt);
        const after = await roundTrip(s!.c, NEXT, true);
        trials.push({ sent: true, onTarget: hit(o), late: hit(after), connLost: o.kind === 'lost' || after.kind === 'lost' });
        if (o.kind === 'lost' || after.kind === 'lost') await s!.replace();
      }
      emit({ cell: 'reach', variant: v, ...tally(trials), answers, killsAtHop: up.hop.killsSeen - seen, cancelToErrorMs: percentiles(ms) });
    }
    s!.close();
  },

  /** KILL QUERY on an idle connection, answered before the next command is sent. */
  async idle() {
    const [s] = await open(1);
    const n = scale(P.idle.n);
    const kinds: [string, () => Promise<Outcome>][] = [
      ['query', () => roundTrip(s!.c, NEXT, true)],
      ['prepare+execute', async () => {
        try {
          const st = await s!.c.prepare(NEXT);
          const r = await st.execute();
          await st.close();
          return { kind: r.kind === 'rows' && Number(r.rows[0]![0]) === 0 ? 'clean' : 'silent', at: nowMs() };
        } catch (e) { return { kind: (e as { errno?: number }).errno === 1317 ? 'killed' : 'error', errno: (e as { errno?: number }).errno, at: nowMs() }; }
      }],
      ['ping then query', async () => { await s!.c.ping(); return roundTrip(s!.c, NEXT, true); }],
      ['insert in a transaction', async () => {
        const a = await roundTrip(s!.c, 'BEGIN');
        const b = await roundTrip(s!.c, "INSERT INTO w SELECT 'idle', SUM(SLEEP(0.002)) FROM t3");
        const r = await s!.c.rows("SELECT COALESCE(SUM(i),0) FROM w WHERE tag='idle'");
        await roundTrip(s!.c, 'ROLLBACK');
        return hit(a) ? a : hit(b) ? b : { kind: Number(r[0]![0]) === 0 ? 'clean' : 'silent', at: nowMs() };
      }],
    ];
    const attempts: [string, Variant][] = [['F1', 'F1'], ['F2', 'F2']];
    for (const [name, v] of attempts.filter(([, v]) => variants().includes(v))) {
      for (const [kind, run] of kinds) {
        const trials: Trial[] = [];
        let other = 0;
        for (let i = 0; i < n; i++) {
          const k = await cancel(s!.k, 'F1', s!.tid, '');
          if (name === 'F2') await roundTrip(s!.c, 'DO 1');
          const o = await run();
          if (o.kind === 'error' || o.kind === 'lost') { other++; await s!.replace(); }
          await settle();
          trials.push({ sent: true, late: hit(o), cancelClosed: k.ok });
        }
        emit({ cell: 'idle', variant: v, kind, ...tally(trials), otherErrors: other });
      }
    }
    s!.close();
  },

  async sweep() {
    const sessions = await open(workers());
    for (const delay of P.cancelDelaysMs as number[]) {
      for (const ms of P.durationsMs as number[]) {
        up.hop.cancelDelayMs = 0;
        const rt = await medianRt(sessions[0]!, ms);
        up.hop.cancelDelayMs = delay;
        for (const v of variants()) {
          const n = scale(delay === 0 ? P.sweep.natural : P.sweep.delayed);
          const trials = await spread(n, sessions, (s) => trial(s, { v, ms, offsetMs: offsetAround(rt) }));
          emit({ cell: 'sweep', variant: v, cancelDelayMs: delay, durationMs: ms, ...tally(trials), medianRtMs: rt });
        }
      }
    }
    sessions.forEach((s) => s.close());
  },

  /** Another client on the same proxy (pool size 1 where the proxy shares): does A's kill reach B? */
  async cross() {
    const a = await Session.open(), b = await Session.open();
    // How many server threads the two clients have between them, counted on the server. Reading a @@ variable through
    // ProxySQL would turn multiplexing off, so the clients are not asked.
    await a.c.query('SELECT 1'); await b.c.query('SELECT 1');
    const cli = up.server.family === 'mysql' ? 'mysql' : 'mariadb';
    const backends = Number(sh(`docker exec -e MYSQL_PWD=fs24-throwaway fs24-${up.server.id} ${cli} -h127.0.0.1 -uroot -N -e "SELECT COUNT(*) FROM information_schema.processlist WHERE user='app'"`).trim());
    const n_ = up.kind === 'maxshared' ? P.cross.maxshared : P.cross;
    for (const delay of P.cancelDelaysMs as number[]) {
      for (const v of variants()) {
        let stop = false, bStatements = 0, bHits = 0, bLost = 0;
        up.hop.cancelDelayMs = 0;
        const rt = await medianRt(a, P.cross.durationMs);
        const other = (async () => {
          while (!stop) {
            const o = await roundTrip(b.c, `SELECT SUM(SLEEP(${P.cross.otherSleepSeconds})) FROM t3`, true);
            bStatements++;
            if (hit(o)) bHits++;
            if (o.kind === 'lost' || o.kind === 'error') { bLost++; await b.replace(); }
          }
        })();
        const rtShared = await medianRt(a, P.cross.durationMs);
        up.hop.cancelDelayMs = delay;
        const trials = await spread(scale(delay === 0 ? n_.natural : n_.delayed), [a], (s) => trial(s, { v, ms: P.cross.durationMs, offsetMs: offsetAround(rtShared) }));
        stop = true;
        await other;
        emit({ cell: 'cross', variant: v, cancelDelayMs: delay, durationMs: P.cross.durationMs, ...tally(trials), medianRtMs: rt, medianRtSharedMs: rtShared, otherStatements: bStatements, otherClientHits: bHits, otherLost: bLost, serverThreadsOfBothClients: backends });
      }
    }
    a.close(); b.close();
  },

  /** The boundary of the fences: the next statement is already on the wire when the kill is sent. */
  async pipeline() {
    const sessions = await open(workers());
    const vs = variants().filter((v) => v === 'F1' || v === 'F5');
    for (const delay of P.cancelDelaysMs as number[]) {
      for (const ms of P.pipeline.durationsMs as number[]) {
        up.hop.cancelDelayMs = 0;
        const rt = await medianRt(sessions[0]!, ms);
        up.hop.cancelDelayMs = delay;
        for (const v of vs) {
          const trials = await spread(scale(P.pipeline.n), sessions, (s) => trial(s, { v, ms, pipelined: true, offsetMs: offsetAround(rt) }));
          emit({ cell: 'pipeline', variant: v, cancelDelayMs: delay, durationMs: ms, ...tally(trials), medianRtMs: rt });
        }
      }
    }
    sessions.forEach((s) => s.close());
  },

  async behaviour() {
    for (const row of await behaviour(up)) emit({ cell: 'behaviour', ...row });
  },

  /**
   * Behind a proxy a client has two ids: the one in the greeting and SELECT CONNECTION_ID(). Each of 30 sessions reads
   * both; then KILL QUERY by the first session's CONNECTION_ID() is sent while it runs a statement, and (where the two ids
   * differ) while another client whose greeting id is that number runs one too.
   */
  async ids() {
    const cs: Connection[] = [];
    for (let i = 0; i < 30; i++) { const c = await connect(up.conn); c.strictSeq = false; cs.push(c); }
    const k = await connect(up.conn); k.strictSeq = false;
    const reported: number[] = [];
    for (const c of cs) reported.push(Number((await c.rows('SELECT CONNECTION_ID()'))[0]![0]));
    const greeting = cs.map((c) => c.greeting.connectionId);
    const same = reported.filter((r, i) => r === greeting[i]).length;
    // Where the two differ, open and close sessions until one gets the greeting id that equals session 0's CONNECTION_ID().
    let victim: Connection | null = null;
    if (same < cs.length) {
      for (let n = 0; n < 20000 && !victim; n++) {
        const c = await connect(up.conn); c.strictSeq = false;
        if (c.greeting.connectionId === reported[0]) victim = c; else { await c.close(); if (c.greeting.connectionId > reported[0]!) break; }
      }
    }
    const results: Record<string, number> = {};
    for (let n = 0; n < (smoke ? 2 : 20); n++) {
      const long = sqlFor(300);
      await cs[0]!.send(comQuery(long), 'query');
      const own = answer(cs[0]!, true);
      let other: Promise<Outcome> | null = null;
      if (victim) { await victim.send(comQuery(long), 'query'); other = answer(victim, true); }
      await sleep(100);
      const res = await cancel(k, 'F1', reported[0]!, '');
      const a0 = await own, a1 = other ? await other : null;
      const key = `own ${a0.kind}${a1 ? `, other client ${a1.kind}` : ''}, kill ${res.errno ?? 'ok'}`;
      results[key] = (results[key] ?? 0) + 1;
    }
    emit({ cell: 'ids', sessions: cs.length, connectionIdEqualsGreetingId: same, strangerWithThatGreetingId: victim !== null, killByConnectionId: results });
    cs.forEach((c) => c.destroy()); victim?.destroy(); k.destroy();
  },
};

up = await bringUp(id, Number(process.env.HOP ?? 35501));
const startedAt = new Date().toISOString();
let failed = false;
try {
  if (!cells[cell]) throw new Error(`unknown cell ${cell}`);
  await cells[cell]!();
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  const dir = smoke ? WORK + 'smoke/' : RESULTS;
  mkdirSync(dir, { recursive: true });
  if (!failed) writeFileSync(`${dir}${id}.${cell}${only ? '.' + only : ''}.json`, JSON.stringify({ target: id, cell, serverVersion: up.serverVersion, proxy: up.proxyVersion ?? null, startedAt, finishedAt: new Date().toISOString(), protocolSha256: freeze?.protocolSha256 ?? null, rulesSha256: freeze?.rulesSha256 ?? null, rows, examples }, null, 1) + '\n');
  await up.down();
}
process.exit(failed ? 1 : 0);
