// Bound and eviction (FS-20 step 4). 1,600 query shapes through 4 client connections of the candidate (N2 + fallback), unbounded against a count cap (256) or a byte cap
// (4 MiB of SQL text), measured on the backends: pg_prepared_statements, memory contexts (pg_backend_memory_contexts in the session, pg_get_process_memory_contexts
// from the control connection) and VmRSS. Then what the pipelined Close does: client round trips per eviction (20 ms delay proxy) and what the backends keep.
// bun scripts/bound.ts <target> <shapes: std|long> <cap: unb|count|bytes> [out.jsonl]
import { appendFileSync } from 'node:fs';
import { PgConn } from './lib/client.ts';
import { Session, type Policy } from './lib/driver.ts';
import { INT4 } from './lib/shapes.ts';
import { ctl, ctlObjects, rssKb, killPoolerBackends } from './lib/ctl.ts';
import { RecordingProxy, roundTrips } from './lib/proxy.ts';
import { checkFreeze } from './freeze.ts';
import { bringUp, bringUpDirect, CLIENT_PROXY_PORT, type Handle } from './poolers.ts';

export const CAPS = { unb: { maxStmts: Infinity, maxBytes: Infinity }, count: { maxStmts: 256, maxBytes: Infinity }, bytes: { maxStmts: Infinity, maxBytes: 4 * 1024 * 1024 } } as const;
export const SHAPES_TOTAL = 1600, CLIENTS = 4, EXECS = 6, CHUNK = 100;

/** A "std" shape: a four-table join with distinct literals (distinct text), a few kB of plan state each. A "long" shape adds a ~6 kB NOT IN list (text size, for the byte cap). */
export function shapeSql(k: number, kind: 'std' | 'long'): string {
  const pad = kind === 'long' ? ` AND a.v NOT IN (${Array.from({ length: 450 }, (_, i) => `'zz${k}_${i}'`).join(',')})` : '';
  return `SELECT a.id, a.v, b.v AS bv, c.v AS cv, d.v AS dv, length(a.v) + length(b.v) AS len, ${k} AS k FROM kv a JOIN kv b ON b.id = a.id + ${1 + (k % 3)} LEFT JOIN kv c ON c.id = a.id + ${k % 5} JOIN kv d ON d.id = a.id WHERE a.id = $1 AND a.v <> 'x${k}' AND (b.v LIKE 'v-%' OR c.v IS NULL)${pad} ORDER BY a.id LIMIT ${1 + (k % 9)}`;
}

/** Backends of the target: for a pooler the pids the server-side proxy saw (open connections); direct, the clients' own. */
const livePids = (h: Handle, sessions: Session[]): number[] =>
  h.target.mode === 'direct' ? sessions.map((s) => s.conn.backendPid) : [...h.sproxy.conns.values()].filter((c) => c.pid && !c.closedAt).map((c) => c.pid!);

/** Prepared statements per backend, read through the pooler: transactions held open together so they sit on different server connections. */
interface Seen { n: number; b: number }
async function readback(h: Handle, want: number[]): Promise<Record<number, Seen>> {
  const t = h.target; const seen: Record<number, Seen> = {};
  for (let attempt = 0; attempt < 12 && !want.every((p) => p in seen); attempt++) {
    const hold = Array.from({ length: 4 }, async () => {
      const c = await PgConn.connect({ host: t.host, port: t.port, user: t.user, password: t.password, database: t.database, connectTimeoutMs: 15000 });
      const s = new Session(c, { scheme: 'N2', fallback: false, ...CAPS.unb }, { n: 0 });
      await s.simple('BEGIN');
      const r = await s.simple('SELECT pg_backend_pid() AS pid, (SELECT count(*) FROM pg_prepared_statements) AS n, (SELECT sum(total_bytes) FROM pg_backend_memory_contexts) AS b');
      const row = r.rawRows[0]; if (row) seen[Number(new TextDecoder().decode(row[0]!))] = { n: Number(new TextDecoder().decode(row[1]!)), b: Number(new TextDecoder().decode(row[2]!)) };
      await s.simple('SELECT pg_sleep(0.3)'); await s.simple('COMMIT'); s.close();
    });
    await Promise.all(hold);
  }
  return seen;
}

/** Direct: each client reads its own backend. */
async function directView(sessions: Session[]): Promise<Record<number, Seen>> {
  const out: Record<number, Seen> = {};
  for (const s of sessions) {
    const a = await s.simple('SELECT (SELECT count(*) FROM pg_prepared_statements) AS n, (SELECT sum(total_bytes) FROM pg_backend_memory_contexts) AS b');
    out[s.conn.backendPid] = { n: Number(new TextDecoder().decode(a.rawRows[0]![0]!)), b: Number(new TextDecoder().decode(a.rawRows[0]![1]!)) };
  }
  return out;
}

export async function runBound(h: Handle, kind: 'std' | 'long', cap: keyof typeof CAPS, out?: string): Promise<void> {
  const target = h.target.id; const recorded = !!out; const frozen = recorded ? checkFreeze() : null;
  {
    await ctl('CREATE TABLE IF NOT EXISTS kv (id int PRIMARY KEY, v text); TRUNCATE kv; INSERT INTO kv SELECT g, \'v-\' || g FROM generate_series(1, 2200) g');
    if (target !== 'direct') { await killPoolerBackends(); await new Promise((r) => setTimeout(r, 700)); }
    h.sproxy?.reset();
    const start = Date.now();
    const policy: Policy = { scheme: 'N2', fallback: true, ...CAPS[cap] };
    const sessions: Session[] = [];
    for (let i = 0; i < CLIENTS; i++) sessions.push(new Session(await PgConn.connect({ host: h.target.host, port: h.target.port, user: h.target.user, password: h.target.password, database: h.target.database, appName: `fs20b${i}`, connectTimeoutMs: 15000 }), policy, { n: 0 }));
    const counters = { ops: 0, ok: 0, fallbacks: 0, errors: {} as Record<string, number>, closesSent: 0, evictionOps: 0, wrong: 0 };
    const checkpoints: Record<string, unknown>[] = [];
    const runChunk = async (i: number, from: number, to: number) => {
      const s = sessions[i]!;
      for (let n = from; n < to; n++) {
        const k = (n + i * 400) % SHAPES_TOTAL; const sql = shapeSql(k, kind);
        for (let e = 0; e < EXECS; e++) {
          const ex = await s.exec(sql, [INT4], [String(1 + ((k * 7 + e) % 400))]);
          counters.ops++; counters.closesSent += ex.evicted; if (ex.evicted) counters.evictionOps++; if (ex.fallbackUsed) counters.fallbacks++;
          if (ex.firstError) counters.errors[ex.firstError.code] = (counters.errors[ex.firstError.code] ?? 0) + 1;
          const f = ex.final; const row = f.rawRows[0]?.map((c) => (c === null ? null : new TextDecoder().decode(c)));
          if (!f.errors.length && f.cols?.[6] === 'k' && row?.[6] === String(k) && row[0] === String(1 + ((k * 7 + e) % 400))) counters.ok++; else if (!f.errors.length) counters.wrong++;
        }
      }
    };
    for (let from = 0; from < SHAPES_TOTAL; from += CHUNK) {
      await Promise.all(sessions.map((_, i) => runChunk(i, from, from + CHUNK)));
      const shapesDone = from + CHUNK;
      if (shapesDone % 200 !== 0 && shapesDone !== SHAPES_TOTAL && shapesDone !== 100) continue;
      const pids = livePids(h, sessions); const rss = rssKb(pids);
      const seen = target === 'direct' ? await directView(sessions) : await readback(h, pids);
      const cps = Object.entries(seen).map(([pid, v]) => ({ pid: Number(pid), rssKb: rss[Number(pid)] ?? null, prepared: v.n, ctxBytes: v.b }));
      checkpoints.push({ shapes: shapesDone, live: sessions.reduce((a, s) => a + s.cache.size, 0), backends: cps });
    }
    const pids = livePids(h, sessions);
    const seenEnd = target === 'direct' ? await directView(sessions) : await readback(h, pids);
    const prepared = Object.fromEntries(Object.entries(seenEnd).map(([p, v]) => [p, v.n]));
    const serverCloses = h.sproxy ? h.sproxy.msgs.filter((m) => m.dir === 'c2s' && m.type === 'C' && (m.d as any)?.kind === 'S').length : null;
    const serverParses = h.sproxy ? h.sproxy.msgs.filter((m) => m.dir === 'c2s' && m.type === 'P').length : null;
    const row = {
      kind: 'bound', target, shapes: kind, cap, start, end: Date.now(), freeze: frozen?.rulesSha256.slice(0, 12) ?? null,
      counters, liveClientEntries: sessions.reduce((a, s) => a + s.cache.size, 0), liveClientBytes: sessions.reduce((a, s) => a + s.cache.bytes, 0),
      checkpoints, final: { backendsKnown: pids.length, preparedPerBackend: prepared, preparedTotal: Object.values(prepared).reduce((a, b) => a + b, 0), coverage: pids.filter((p) => p in prepared).length },
      server: { closeStatementsSeen: serverCloses, parsesSeen: serverParses },
    };
    for (const s of sessions) s.close();
    if (out) appendFileSync(out, JSON.stringify(row) + '\n'); else console.log(JSON.stringify(row, null, 1));
  }
}

/** Pipelined Close: 3 clients, count cap 8, 20 ms one-way delay proxy; round trips per operation with and without an eviction, and what each backend keeps. */
export async function runCloseRt(h: Handle, out?: string): Promise<void> {
  const target = h.target.id; const recorded = !!out; const frozen = recorded ? checkFreeze() : null;
  const cproxy = new RecordingProxy({ name: 'client-side', port: CLIENT_PROXY_PORT, targetHost: h.target.host, targetPort: h.target.port, delayMs: 20, keepHex: false, sqlMax: 60 });
  try {
    await cproxy.start();
    await ctl('CREATE TABLE IF NOT EXISTS kv (id int PRIMARY KEY, v text); TRUNCATE kv; INSERT INTO kv SELECT g, \'v-\' || g FROM generate_series(1, 2200) g');
    if (target !== 'direct') { await killPoolerBackends(); await new Promise((r) => setTimeout(r, 700)); }
    h.sproxy?.reset(); cproxy.reset();
    const start = Date.now();
    const policy: Policy = { scheme: 'N2', fallback: true, maxStmts: 8, maxBytes: Infinity };
    const sessions: Session[] = [];
    for (let i = 0; i < 3; i++) sessions.push(new Session(await PgConn.connect({ host: '127.0.0.1', port: CLIENT_PROXY_PORT, user: h.target.user, password: h.target.password, database: h.target.database, appName: `fs20c${i}`, connectTimeoutMs: 15000 }), policy, { n: 0 }));
    const ops: { app: string; t0: number; t1: number; fl: number; ev: number; parsed: boolean; fb: boolean }[] = [];
    await Promise.all(sessions.map(async (s, i) => {
      for (let n = 0; n < 40; n++) {
        const k = i * 1000 + n; // 40 new shapes per client: the 9th on evicts one each; every second op re-uses the previous shape (a hit)
        for (const kk of [k, k]) {
          const t0 = performance.timeOrigin + performance.now();
          const ex = await s.exec(shapeSql(kk, 'std'), [INT4], [String(1 + (kk % 400))]);
          ops.push({ app: `fs20c${i}`, t0, t1: performance.timeOrigin + performance.now(), fl: ex.flushes, ev: ex.evicted, parsed: ex.parsed, fb: ex.fallbackUsed });
        }
      }
    }));
    const app2conn = new Map<string, number>(); for (const [id, c] of cproxy.conns) if (c.app) app2conn.set(c.app, id);
    const cat: Record<string, { trips: Record<number, number>; c2sChunks: Record<number, number> }> = {};
    for (const o of ops) {
      const x = roundTrips(cproxy.chunks, app2conn.get(o.app)!, o.t0 - 2, o.t1 - 10);
      const c = (o.fb ? 'fallback' : o.ev ? 'evict' : o.parsed ? 'parse' : 'hit');
      const e = (cat[c] ??= { trips: {}, c2sChunks: {} }); e.trips[x.trips] = (e.trips[x.trips] ?? 0) + 1; e.c2sChunks[x.c2sChunks] = (e.c2sChunks[x.c2sChunks] ?? 0) + 1;
    }
    const clientCloses = ops.reduce((a, o) => a + o.ev, 0);
    const cs = cproxy.msgs.filter((m) => m.dir === 'c2s' && m.type === 'C' && (m.d as any)?.kind === 'S').length;
    const ss = h.sproxy ? h.sproxy.msgs.filter((m) => m.dir === 'c2s' && m.type === 'C' && (m.d as any)?.kind === 'S').length : null;
    const pids = target === 'direct' ? sessions.map((s) => s.conn.backendPid) : [...h.sproxy.conns.values()].filter((c) => c.pid && !c.closedAt).map((c) => c.pid!);
    const seenEnd = target === 'direct' ? await directView(sessions) : await readback(h, pids);
    const prepared = Object.fromEntries(Object.entries(seenEnd).map(([p, v]) => [p, v.n]));
    const row = { kind: 'close-rt', target, start, end: Date.now(), freeze: frozen?.rulesSha256.slice(0, 12) ?? null, ops: ops.length, categories: cat, closeStatementsClientSent: cs, closeStatementsExpected: clientCloses, closeStatementsAtServerLink: ss,
      liveClientEntries: sessions.reduce((a, s) => a + s.cache.size, 0), preparedPerBackend: prepared, preparedTotal: Object.values(prepared).reduce((a, b) => a + b, 0), coverage: pids.filter((p) => p in prepared).length, backendsKnown: pids.length };
    for (const s of sessions) s.close();
    if (out) appendFileSync(out, JSON.stringify(row) + '\n'); else console.log(JSON.stringify(row, null, 1));
  } finally { await cproxy.stop(); }
}

if (import.meta.main) {
  const a = process.argv.slice(2); const close = a[0] === 'close-rt'; if (close) a.shift();
  const target = a[0] ?? 'direct'; const h = target === 'direct' ? await bringUpDirect() : await bringUp(target);
  try { if (close) await runCloseRt(h, a[1]); else await runBound(h, (a[1] ?? 'std') as 'std' | 'long', (a[2] ?? 'unb') as keyof typeof CAPS, a[3]); } finally { await h.down(); }
}
