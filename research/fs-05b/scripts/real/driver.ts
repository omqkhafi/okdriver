// Runs a plan of real-server cells and appends one JSON line per attempt to work/raw/<plan>.jsonl (ignored; results/runs.jsonl is made from it).
// bun scripts/real/driver.ts <plan> [cellFilter]    run under `taskset -c 0`; scripts/real/run-plan.sh restarts it after a watchdog exit.
// Run order inside a cell: interleaved (run 0 of every arm, then run 1 of every arm, ...) so that drift of the machine hits every arm alike.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { agg } from '../core/stats.ts';
import { stmtsPerUnit, mixById } from '../core/workload.ts';
import { cellId, loadId, loadProxyConfig, RAW, runKey, runOnce, startProxies, stopProxies, FAST_TARGET, WARM_MS, type Cell, type RunResult, type RunSpec } from './run-real.ts';

export const ATTEMPTS = 2; // rules.json didNotFinish.attempts
const c = (rtt: Cell['rtt'], mix: string, shape: Cell['shape'], sharing: boolean): Cell => ({ rtt, mix, shape, sharing });
export const DIRECT_CELLS: Cell[] = [c('loop', 'm0-fast', 'standalone', true), c('d4', 'm0-fast', 'standalone', true), c('d20', 'm0-fast', 'standalone', true), c('loop', 'm2-sleep50-1', 'standalone', true), c('d20', 'm2-sleep50-1', 'standalone', true)];
export const S2_CONFIGS = ['control', 'fixed:16', 'fixed:64', 'fixed:128', 'fixed:256', 'rtt-aware', 'aimd', 'latency-aware'];
interface Arm { label: string; config: string }
interface PlanCell { cell: Cell; arms: Arm[]; fracs: number[]; fastTarget?: number; runs?: number; pauseMs?: number; tstarFrom?: string }
const arms = (label: string, configs: string[]): Arm[] => configs.map((config) => ({ label, config }));
export const PLANS: Record<string, PlanCell[]> = {
  // step 1: the same policy twice (arms a and b), two policies, on the cells of step 2
  null: DIRECT_CELLS.map((cell) => ({ cell, arms: [...arms('null-a', ['rtt-aware', 'fixed:128']), ...arms('null-b', ['rtt-aware', 'fixed:128'])], fracs: [0.5, 0.8] })),
  s2: DIRECT_CELLS.map((cell) => ({ cell, arms: arms('s2', S2_CONFIGS), fracs: [0.5, 0.8] })),
  // step 3: PgBouncer 1.26.1 listens on 55432 (FS05B_PG_PORT unchanged), Postgres on another port; reduced cells, two policies
  s3: [c('loop', 'm0-fast', 'standalone', true), c('d20', 'm0-fast', 'standalone', true)].map((cell) => ({ cell, arms: arms('s3', ['fixed:128', 'rtt-aware']), fracs: [0.5, 0.8] })),
  // step 3, attribution (outside the rule): loopback behind PgBouncer with control and fixed:16, at the open rates of plan s3 (T* taken from s3), to see whether the waits seen at depth 128 follow the depth
  s3x: [{ cell: c('loop', 'm0-fast', 'standalone', true), arms: arms('s3x', ['control', 'fixed:16']), fracs: [0.5, 0.8], tstarFrom: 's3' }],
  // step 3, query-count check: PgBouncer's own statement count against the proxy's count of statements sent and results delivered, per run (PgBouncer started with stats_period = 1,
  // pauses between runs so that the 250 ms samples of the admin console bracket each run). Closed loop only, through the proxy (loopback through the zero-delay proxy).
  s3q: (['loopT', 'd20'] as const).map((rtt) => ({ cell: c(rtt, 'm0-fast', 'standalone', true), arms: arms('s3q', ['fixed:128', 'rtt-aware']), fracs: [], runs: 3, pauseMs: 2500 })),
  // step 4: sharing off, delayed, 100,000 fast statements per open-loop run (no fastTarget override)
  s4: [c('d4', 'm0-fast', 'standalone', false), c('d20', 'm0-fast', 'standalone', false)].map((cell) => ({ cell, arms: arms('s4', ['control', 'latency-aware']), fracs: [0.5, 0.8] })),
};

// The error-injection correctness pass (1% of fast statements divide by zero; the error must reach only the statement that raised it): every config, loopback and
// 19.5 ms, standalone statements and pipelines of 8, sharing on, one run each, open loop at a fixed rate. The unique-id check also runs in every run of every other plan.
export const CORRECT: { cell: Cell; rate: number }[] = (['loop', 'd20'] as const).flatMap((rtt) => (['standalone', 'pipeline8'] as const).map((shape) => ({ cell: c(rtt, 'm0-fast', shape, true), rate: rtt === 'd20' ? 3000 : 8000 })));

export type Lines = Map<string, RunResult[]>; // key -> attempts in file order
export function loadLines(file: string): Lines {
  const m: Lines = new Map();
  if (existsSync(file)) for (const l of readFileSync(file, 'utf8').split('\n')) if (l) { try { const r = JSON.parse(l) as RunResult; const k = runKey(r.spec); (m.get(k) ?? m.set(k, []).get(k)!).push(r); } catch { /* partial line */ } }
  return m;
}
const finished = (a: RunResult[] | undefined) => !!a && (a.some((r) => r.ok) || a.length >= ATTEMPTS);
/** Longest a run may take before the watchdog declares it did not finish: its planned length plus a generous grace. */
function limitMs(spec: RunSpec): number {
  if (spec.load.kind === 'closed') return 60000;
  const L = spec.load; const fastFrac = 1 - mixById(spec.cell.mix).slowShare;
  return WARM_MS + ((L.fastTarget ?? FAST_TARGET) / (L.rate * fastFrac)) * 1000 + 6000 + 90000;
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function runPlan(plan: string, filter?: string): Promise<void> {
  const cells = plan === 'correct' ? [] : PLANS[plan]; if (!cells) throw new Error(`plans: ${Object.keys(PLANS).join(', ')}, correct`);
  const file = RAW + `${plan}.jsonl`;
  const lines = loadLines(file);
  loadProxyConfig();
  const need = new Set(plan === 'correct' ? ['d20'] : cells.filter((p) => p.cell.rtt !== 'loop').map((p) => p.cell.rtt as string));
  startProxies([...need]);
  process.on('exit', stopProxies);
  await sleep(1500);
  let pause = 0;
  const exec = async (spec: RunSpec): Promise<RunResult | undefined> => {
    const k = runKey(spec);
    while (!finished(lines.get(k))) {
      const attempt = (lines.get(k)?.length ?? 0) + 1;
      let r: RunResult;
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const t0 = Date.now();
      try {
        r = await Promise.race([runOnce(spec), new Promise<never>((_, rej) => { timer = setTimeout(() => { timedOut = true; rej(new Error('watchdog: run exceeded its limit')); }, limitMs(spec)); })]);
      } catch (e: any) { r = { spec, ok: false, error: String(e?.message ?? e) } as RunResult; }
      clearTimeout(timer);
      (r as any).attempt = attempt; (r as any).epoch = [t0, Date.now()];
      appendFileSync(file, JSON.stringify(r) + '\n'); (lines.get(k) ?? lines.set(k, []).get(k)!).push(r);
      console.log(`${spec.label} ${cellId(spec.cell)} ${spec.config} ${loadId(spec.load)} run${spec.run} try${attempt}: ${r.ok ? `thr=${r.thr.toFixed(0)} p999=${r.fastP999.toFixed(2)} slowP99=${r.slowP99.toFixed(1)} cpu=${r.cpuUsPerStmt.toFixed(1)}us util=${r.util.toFixed(2)}${r.overloaded ? ' OVERLOADED' : ''} defects=${JSON.stringify(r.defects)}` : 'FAILED ' + r.error}`);
      if (timedOut) { console.log('watchdog fired: leaving the process so that the supervisor restarts it with clean connections'); process.exit(3); }
      if (!r.ok) await sleep(1000);
      else if (pause) await sleep(pause);
    }
    return lines.get(k)!.find((x) => x.ok);
  };
  if (plan === 'correct') for (const { cell, rate } of CORRECT) for (const config of S2_CONFIGS)
    await exec({ cell, config, label: 'correct', errRate: 0.01, run: 0, load: { kind: 'open', rate, frac: 0.5, seconds: 6 } });
  for (const pc of cells) {
    if (filter && !cellId(pc.cell).includes(filter)) continue;
    const med: number[] = [];
    pause = pc.pauseMs ?? 0;
    const N = pc.runs ?? 5;
    for (let run = 0; run < N; run++) for (const a of pc.arms) await exec({ cell: pc.cell, config: a.config, label: a.label, load: { kind: 'closed', n: 2048 }, run });
    for (const a of pc.arms) { const t = agg(Array.from({ length: N }, (_, i) => lines.get(runKey({ cell: pc.cell, config: a.config, label: a.label, load: { kind: 'closed', n: 2048 }, run: i }))?.find((x) => x.ok)?.thr ?? NaN)).med; if (Number.isFinite(t)) med.push(t); }
    let tstar = Math.max(...med);
    if (pc.tstarFrom) { const ls = loadLines(RAW + `${pc.tstarFrom}.jsonl`); const m = new Map<string, number[]>(); for (const [, att] of ls) { const r = att.find((x) => x.ok); if (r && cellId(r.spec.cell) === cellId(pc.cell) && r.spec.load.kind === 'closed') (m.get(r.spec.config) ?? m.set(r.spec.config, []).get(r.spec.config)!).push(r.thr); } tstar = Math.max(...[...m.values()].map((v) => agg(v).med)); }
    if (!pc.fracs.length) continue;
    console.log(`${cellId(pc.cell)} T*=${tstar.toFixed(0)} (stmts per unit ${stmtsPerUnit(pc.cell.shape)})`);
    for (const frac of pc.fracs) for (let run = 0; run < N; run++) for (const a of pc.arms)
      await exec({ cell: pc.cell, config: a.config, label: a.label, load: { kind: 'open', rate: Math.round(frac * tstar), frac, fastTarget: pc.fastTarget }, run });
  }
  stopProxies(); process.exit(0);
}
if (import.meta.main) await runPlan(process.argv[2] ?? '', process.argv[3]);
