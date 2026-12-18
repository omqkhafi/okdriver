// One client process of a cell: CLIENTS_PER_PROC connections, each with its own statement cache, a shared per-process counter (N0), and the workload of its mode.
// Started by scripts/cell.ts as a separate OS process (the FS-20 incident had two processes behind one pooler). Reads its configuration as JSON from argv[2],
// waits for `startAt` so both processes begin together, and prints one JSON line.
import { PgConn, nowMs } from './lib/client.ts';
import { Session, type Policy, type ExecResult } from './lib/driver.ts';
import { SHAPES, READS, DELETES, verify, rng, R_KEYS, dKey, D_PER_CLIENT, INT4, CLIENTS_PER_PROC, type Shape } from './lib/shapes.ts';

interface Cfg {
  host: string; port: number; user: string; password: string; database: string;
  mode: 'wrong' | 'adv1' | 'adv2';
  scheme: Policy['scheme']; fallback: boolean; maxStmts: number | null; maxBytes: number | null;
  proc: number; ops: number; seed: number; startAt: number; appPrefix: string; trace: boolean;
}
const cfg: Cfg = JSON.parse(process.argv[2]!);
const policy: Policy = { scheme: cfg.scheme, fallback: cfg.fallback, maxStmts: cfg.maxStmts ?? Infinity, maxBytes: cfg.maxBytes ?? Infinity };
const procCounter = { n: 0 }; // the per-process counter of scheme N0

interface Counts {
  ops: number; okFirst: number; okFinal: number; e26000: number; e42P05: number; eOther: Record<string, number>; e2nd: Record<string, number>;
  wrong: { columns: number; command: number; rows: number; values: number }; wrongOps: number;
  fallbacks: number; fallbackOk: number; typed: number; connLost: number; reconnects: number; closesSent: number; flushes: number; parsedFirst: number; evictionOps: number;
}
const zero = (): Counts => ({ ops: 0, okFirst: 0, okFinal: 0, e26000: 0, e42P05: 0, eOther: {}, e2nd: {}, wrong: { columns: 0, command: 0, rows: 0, values: 0 }, wrongOps: 0, fallbacks: 0, fallbackOk: 0, typed: 0, connLost: 0, reconnects: 0, closesSent: 0, flushes: 0, parsedFirst: 0, evictionOps: 0 });
const counts = zero();
const samples: Record<string, unknown>[] = [];
const targeted: number[] = []; const acked: number[] = [];
const opTrace: Record<string, unknown>[] = [];
const bump = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };

async function connect(c: number, n: number): Promise<Session> {
  const app = `${cfg.appPrefix}-p${cfg.proc}c${c}r${n}`;
  const conn = await PgConn.connect({ host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.database, appName: app, connectTimeoutMs: 15000 });
  (conn as any).app = app;
  return new Session(conn, policy, procCounter);
}

/** Folds one finished exec into the counters. `check(resp)` is the verdict of the response against what was asked. */
function account(ex: ExecResult, check: (r: ExecResult['resps'][number]) => ReturnType<typeof verify>, ctx: Record<string, unknown>): { okFinal: boolean } {
  counts.ops++; counts.flushes += ex.flushes; if (ex.parsed) counts.parsedFirst++; counts.closesSent += ex.evicted; if (ex.evicted) counts.evictionOps++;
  let wrong = false;
  const v1 = check(ex.resps[0]!);
  if (v1.kind === 'ok') counts.okFirst++;
  else if (v1.kind === 'error') { if (v1.code === '26000') counts.e26000++; else if (v1.code === '42P05') counts.e42P05++; else bump(counts.eOther, v1.code); }
  else if (v1.kind === 'conn') counts.connLost++;
  else { wrong = true; counts.wrong[v1.sub]++; if (samples.length < 8) samples.push({ ...ctx, attempt: 1, name: ex.name, why: v1.why }); }
  let finalOk = v1.kind === 'ok';
  if (ex.fallbackUsed) {
    counts.fallbacks++;
    const v2 = check(ex.resps[1]!);
    if (v2.kind === 'ok') { counts.fallbackOk++; finalOk = true; }
    else if (v2.kind === 'error') bump(counts.e2nd, v2.code);
    else if (v2.kind === 'conn') counts.connLost++;
    else { wrong = true; counts.wrong[v2.sub]++; if (samples.length < 8) samples.push({ ...ctx, attempt: 2, why: v2.why }); }
  }
  if (ex.typed) counts.typed++;
  if (wrong) counts.wrongOps++;
  if (finalOk) counts.okFinal++;
  return { okFinal: finalOk };
}

async function runWrong(c: number): Promise<void> {
  const g = cfg.proc * CLIENTS_PER_PROC + c;
  const rand = rng(cfg.seed * 7919 + g * 104729 + 17);
  let n = 0; let s = await connect(c, n);
  let j = 0;
  await sleepUntil(cfg.startAt);
  for (let i = 0; i < cfg.ops; i++) {
    let shape: Shape; let key: number; let isDel = false;
    if (rand() < 0.3 && j < D_PER_CLIENT) { shape = DELETES[Math.floor(rand() * DELETES.length)]!; key = dKey(g, j++); isDel = true; }
    else { shape = READS[Math.floor(rand() * READS.length)]!; key = 1 + Math.floor(rand() * R_KEYS); }
    if (isDel) targeted.push(key);
    const t0 = nowMs();
    let ex: ExecResult;
    try { ex = await s.exec(shape.sql, shape.oids, [String(key)]); }
    catch (e) { counts.ops++; counts.connLost++; bump(counts.eOther, 'client:' + String((e as Error).message).slice(0, 40)); s.dead = true; ex = null as never; }
    const t1 = nowMs();
    if (ex) {
      const { okFinal } = account(ex, (r) => verify(shape, key, r), { shape: shape.id, key, c: g });
      if (isDel && okFinal) acked.push(key);
      if (cfg.trace) opTrace.push({ app: (s.conn as any).app, t0, t1, fl: ex.flushes, fb: ex.fallbackUsed, ev: ex.evicted, err: ex.firstError?.code ?? null, parsed: ex.parsed });
    }
    if (s.dead || s.status === 'E') { // a lost connection: a new one with a new prefix and an empty cache
      if (s.dead) { counts.reconnects++; s.close(); s = await connect(c, ++n); }
    }
  }
  s.close();
}

/** Adversarial: the same SQL text under different session state inside a transaction (SET LOCAL), the multi-tenant pattern behind a transaction pooler. */
async function runAdv(c: number): Promise<void> {
  const g = cfg.proc * CLIENTS_PER_PROC + c;
  const rand = rng(cfg.seed * 31337 + g * 7 + 1);
  const tenant = cfg.proc === 0 ? 'a' : 'b';
  let n = 0; let s = await connect(c, n);
  const sql = cfg.mode === 'adv1' ? 'SELECT id, v FROM items WHERE id = $1' : 'SELECT count(*)::int AS c FROM adv_gt WHERE v = NULL';
  const setup = cfg.mode === 'adv1' ? `BEGIN; SET LOCAL search_path = sp_${tenant}` : `BEGIN; SET LOCAL transform_null_equals = ${tenant === 'a' ? 'on' : 'off'}`;
  const oids = cfg.mode === 'adv1' ? [INT4] : [];
  await sleepUntil(cfg.startAt);
  for (let i = 0; i < cfg.ops; i++) {
    const key = 1 + Math.floor(rand() * 200);
    const params = cfg.mode === 'adv1' ? [String(key)] : [];
    const t0 = nowMs();
    const b = await s.simple(setup);
    if (b.errors.length || b.closed || b.timeout) { counts.ops++; counts.connLost += b.closed || b.timeout ? 1 : 0; bump(counts.eOther, 'setup:' + (b.errors[0]?.code ?? 'conn')); }
    else {
      const ex = await s.exec(sql, oids, params);
      const want = cfg.mode === 'adv1' ? [String(key), `${tenant}-${key}`] : [tenant === 'a' ? '5' : '0'];
      const wantCols = cfg.mode === 'adv1' ? ['id', 'v'] : ['c'];
      account(ex, (r) => {
        if (r.closed) return { kind: 'conn', why: 'closed' } as const;
        if (r.timeout) return { kind: 'conn', why: 'timeout' } as const;
        if (r.errors.length) return { kind: 'error', code: r.errors[0]!.code, message: r.errors[0]!.message } as const;
        const row = r.rawRows[0]?.map((x) => (x === null ? null : new TextDecoder().decode(x)));
        if (JSON.stringify(r.cols) !== JSON.stringify(wantCols) || r.rawRows.length !== 1) return { kind: 'wrong', sub: 'rows', why: `shape of answer ${JSON.stringify(r.cols)} rows ${r.rawRows.length}` } as const;
        if (JSON.stringify(row) !== JSON.stringify(want)) return { kind: 'wrong', sub: 'values', why: `${JSON.stringify(row)} for tenant ${tenant}, expected ${JSON.stringify(want)}` } as const;
        return { kind: 'ok' } as const;
      }, { mode: cfg.mode, tenant, key, c: g });
      if (s.status !== 'I') await s.simple('ROLLBACK'); // an aborted block ends here; a good one has nothing to commit either
      if (cfg.trace) opTrace.push({ app: (s.conn as any).app, t0, t1: nowMs(), fl: ex.flushes, fb: ex.fallbackUsed, ev: ex.evicted, err: ex.firstError?.code ?? null, parsed: ex.parsed });
    }
    if (s.dead) { counts.reconnects++; s.close(); s = await connect(c, ++n); }
  }
  s.close();
}

const sleepUntil = async (t: number) => { const d = t - Date.now(); if (d > 0) await new Promise((r) => setTimeout(r, d)); };

const clients = Array.from({ length: CLIENTS_PER_PROC }, (_, c) => c);
await Promise.all(clients.map((c) => (cfg.mode === 'wrong' ? runWrong(c) : runAdv(c))));
console.log(JSON.stringify({ proc: cfg.proc, counts, samples, targeted, acked, opTrace }));
process.exit(0);
void SHAPES;
