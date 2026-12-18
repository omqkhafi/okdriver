// One cell = one target, one naming scheme, one workload mode: `reps` repetitions of two client processes against the target.
// Each repetition re-seeds the tables through the control connection, runs the two worker processes together, and checks the table afterwards (the oracle).
import { spawn } from 'node:child_process';
import { ctl, ctlObjects, seedKv, killPoolerBackends, SEED_SCHEMA } from './lib/ctl.ts';
import { RecordingProxy, roundTrips } from './lib/proxy.ts';
import { CLIENTS_PER_PROC, D_PER_CLIENT, PROCS, R_KEYS, dKey } from './lib/shapes.ts';
import { CLIENT_PROXY_PORT, type Handle } from './poolers.ts';

export interface CellSpec {
  name: string; mode: 'wrong' | 'adv1' | 'adv2';
  scheme: 'N0' | 'N1' | 'N2' | 'N3' | 'U'; fallback: boolean; maxStmts: number | null; maxBytes: number | null;
  reps: number; opsPerClient: number;
  /** Put the 20 ms one-way delay proxy between the clients and the pooler and count round trips per operation from its trace. */
  rt: boolean;
}
export interface RepRow {
  rep: number; start: number; end: number;
  counts: Record<string, any>; wrongOps: number; rowsLost: number; ackedButPresent: number; targetedButPresent: number; samples: unknown[];
  rt?: Record<string, number[]>; rtCheck?: { clientFlushes: number; traceTrips: number; mismatches: number };
  workerErrors: string[];
}

const sum = (parts: Record<string, any>[]): Record<string, any> => {
  const out: Record<string, any> = {};
  for (const p of parts) for (const [k, v] of Object.entries(p)) {
    if (typeof v === 'number') out[k] = (out[k] ?? 0) + v;
    else if (v && typeof v === 'object') { out[k] ??= {}; for (const [kk, vv] of Object.entries(v as Record<string, number>)) out[k][kk] = (out[k][kk] ?? 0) + vv; }
  }
  return out;
};

function runWorker(cfg: Record<string, unknown>): Promise<{ out: string; err: string; code: number | null }> {
  return new Promise((res) => {
    const p = spawn('bun', [new URL('./worker.ts', import.meta.url).pathname, JSON.stringify(cfg)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => res({ out, err, code }));
  });
}

export async function prepareCell(h: Handle): Promise<void> {
  await ctl(SEED_SCHEMA);
  if (h.target.mode !== 'direct') { await killPoolerBackends(); await new Promise((r) => setTimeout(r, 700)); }
}

export async function runCell(h: Handle, spec: CellSpec, onRep: (r: RepRow) => void): Promise<void> {
  const t = h.target;
  let cproxy: RecordingProxy | null = null;
  if (spec.rt) { cproxy = new RecordingProxy({ name: 'client-side', port: CLIENT_PROXY_PORT, targetHost: t.host, targetPort: t.port, delayMs: 20, keepHex: false, sqlMax: 80 }); await cproxy.start(); }
  try {
    for (let rep = 0; rep < spec.reps; rep++) {
      await seedKv(PROCS * CLIENTS_PER_PROC, D_PER_CLIENT);
      if (t.mode !== 'direct' && rep > 0) { await killPoolerBackends(); await new Promise((r) => setTimeout(r, 700)); } // every repetition starts on fresh backends
      cproxy?.reset(); h.sproxy?.reset();
      const startAt = Date.now() + 1500; const start = Date.now();
      const base = { host: t.host, port: cproxy ? CLIENT_PROXY_PORT : t.port, user: t.user, password: t.password, database: t.database, mode: spec.mode, scheme: spec.scheme, fallback: spec.fallback,
        maxStmts: spec.maxStmts, maxBytes: spec.maxBytes, ops: spec.opsPerClient, seed: 1000 + rep, startAt, appPrefix: `fs20r${rep}`, trace: spec.rt };
      const runs = await Promise.all(Array.from({ length: PROCS }, (_, proc) => runWorker({ ...base, proc })));
      const end = Date.now();
      const errs: string[] = []; const parts: any[] = [];
      for (const r of runs) {
        const line = r.out.trim().split('\n').filter(Boolean).pop();
        if (!line) { errs.push(`worker exit ${r.code}: ${r.err.slice(0, 300)}`); continue; }
        parts.push(JSON.parse(line));
      }
      // oracle
      let rowsLost = 0, ackedButPresent = 0, targetedButPresent = 0;
      if (spec.mode === 'wrong') {
        const present = new Set((await ctlObjects('SELECT id FROM kv')).map((r) => Number(r.id)));
        for (let k = 1; k <= R_KEYS; k++) if (!present.has(k)) rowsLost++;
        const acked = new Set<number>(parts.flatMap((p) => p.acked)); const targeted = new Set<number>(parts.flatMap((p) => p.targeted));
        for (const k of acked) if (present.has(k)) ackedButPresent++;
        for (const k of targeted) if (!acked.has(k) && present.has(k)) targetedButPresent++;
        // a delete-space key that is gone without any delete aimed at it is a loss too (cannot happen from the workload's own operations)
        for (let c = 0; c < PROCS * CLIENTS_PER_PROC; c++) for (let j = 0; j < D_PER_CLIENT; j++) { const k = dKey(c, j); if (!present.has(k) && !targeted.has(k)) rowsLost++; }
      }
      const counts = sum(parts.map((p) => p.counts));
      const row: RepRow = { rep, start, end, counts, wrongOps: counts.wrongOps ?? 0, rowsLost, ackedButPresent, targetedButPresent, samples: parts.flatMap((p) => p.samples).slice(0, 6), workerErrors: errs };
      if (cproxy) {
        const app2conn = new Map<string, number>(); for (const [id, c] of cproxy.conns) if (c.app) app2conn.set(c.app, id);
        const cats: Record<string, number[]> = {}; let flushes = 0, trips = 0, mism = 0;
        for (const p of parts) for (const o of p.opTrace as any[]) {
          const id = app2conn.get(o.app); if (id === undefined) continue;
          const x = roundTrips(cproxy.chunks, id, o.t0 - 2, o.t1 - 10);
          const cat = (o.fb ? 'fallback' : 'plain') + (o.ev ? '+evict' : '') + (o.parsed ? '+parse' : '');
          (cats[cat] ??= []).push(x.trips); flushes += o.fl; trips += x.trips; if (x.trips !== o.fl) mism++;
        }
        // terse: histogram per category as [trips, count] pairs
        row.rt = Object.fromEntries(Object.entries(cats).map(([k, v]) => { const h: Record<number, number> = {}; for (const x of v) h[x] = (h[x] ?? 0) + 1; return [k, Object.entries(h).flatMap(([a, b]) => [Number(a), b])]; }));
        row.rtCheck = { clientFlushes: flushes, traceTrips: trips, mismatches: mism };
      }
      onRep(row);
    }
  } finally { await cproxy?.stop(); }
}
