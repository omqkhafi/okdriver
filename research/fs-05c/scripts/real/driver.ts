// Copied from research/fs-05b (see README): plans s2, s3, s3q, mc and correct changed, plans s3x and s4 removed, freeze check added.
// Runs a plan of real-server cells and appends one JSON line per attempt to work/raw/<plan>.jsonl (ignored; results/runs.jsonl is made from it).
// bun scripts/real/driver.ts <plan> [cellFilter]    run under `taskset -c 0`; scripts/real/run-plan.sh restarts it after a watchdog exit.
// Run order inside a cell: interleaved (run 0 of every arm, then run 1 of every arm, ...) so that drift of the machine hits every arm alike.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { agg } from '../core/stats.ts';
import { stmtsPerUnit, mixById } from '../core/workload.ts';
import { checkFreeze } from '../freeze.ts';
import { cellId, loadId, loadProxyConfig, RAW, runKey, runOnce, startProxies, stopProxies, FAST_TARGET, WARM_MS, type Cell, type RunResult, type RunSpec } from './run-real.ts';

export const ATTEMPTS = 2; // rules.json didNotFinish.attempts
const c = (rtt: Cell['rtt'], mix: string, shape: Cell['shape'], sharing: boolean): Cell => ({ rtt, mix, shape, sharing });
export const DIRECT_CELLS: Cell[] = [c('loop', 'm0-fast', 'standalone', true), c('d4', 'm0-fast', 'standalone', true), c('d20', 'm0-fast', 'standalone', true), c('loop', 'm2-sleep50-1', 'standalone', true), c('d20', 'm2-sleep50-1', 'standalone', true)];
export const VARIANTS = ['rtt-aware:256', 'rtt-aware:512']; // rtt-aware with DMAX 256 and 512 (FS-05c); `rtt-aware` itself is DMAX 128, FS-05b's policy
export const S2_CONFIGS = ['control', 'fixed:16', 'fixed:64', 'fixed:128', 'fixed:256', 'rtt-aware', 'aimd', 'latency-aware', ...VARIANTS];
/** The variant plan s3 and s3q run next to `rtt-aware`: written by scripts/verdict.ts from plan s2 by the selection rule of protocol.json. */
export function chosenVariant(): string {
  const f = new URL('../../results/variant.json', import.meta.url).pathname;
  if (!existsSync(f)) throw new Error('results/variant.json is missing: run plan s2, export it, and run scripts/verdict.ts first');
  return JSON.parse(readFileSync(f, 'utf8')).variant as string;
}
interface Arm { label: string; config: string }
interface PlanCell { noClosed?: boolean; cell: Cell; arms: Arm[]; fracs: number[]; fastTarget?: number; runs?: number; pauseMs?: number; tstarFrom?: string }
const arms = (label: string, configs: string[]): Arm[] => configs.map((config) => ({ label, config }));
export const PLANS: Record<string, PlanCell[]> = {
  // machine check (protocol.json "machine"): the two reference configs, closed loop only, 3 runs, on the five cells of s2
  mc: DIRECT_CELLS.map((cell) => ({ cell, arms: arms('mc', ['rtt-aware', 'fixed:256']), fracs: [], runs: 3 })),
  // kept from FS-05b for the case that the machine check fails (the floors are then measured again, as in FS-05b)
  null: DIRECT_CELLS.map((cell) => ({ cell, arms: [...arms('null-a', ['rtt-aware', 'fixed:128']), ...arms('null-b', ['rtt-aware', 'fixed:128'])], fracs: [0.5, 0.8] })),
  // step 2 of FS-05b with two more configs: the five cells, closed loop at 2048 callers, open loop at 0.5 and 0.8 of T*, 5 runs per point
  s2: DIRECT_CELLS.map((cell) => ({ cell, arms: arms('s2', S2_CONFIGS), fracs: [0.5, 0.8] })),
};
// Plans behind PgBouncer 1.26.1 (transaction mode, server pool 2; it listens on 55432, Postgres on 25433). `rtt-aware` and the chosen variant. The proxy keeps a depth trace.
// loop: no proxy, as FS-05b (no trace from the proxy; the client trace only); loopT: through the zero-delay proxy (depth trace); d20: through the 19.64 ms proxy.
const poolerCells = [c('loop', 'm0-fast', 'standalone', true), c('loopT', 'm0-fast', 'standalone', true), c('d20', 'm0-fast', 'standalone', true)];
export const planCells = (plan: string): PlanCell[] | undefined => {
  if (plan === 's3') return poolerCells.map((cell) => ({ cell, arms: arms('s3', ['rtt-aware', chosenVariant()]), fracs: [0.5, 0.8] }));
  // count check (as FS-05b s3q): closed loop only, the proxy's Sync and ReadyForQuery counts against PostgreSQL's commit counter; pauses so that the 250 ms samples bracket each run
  if (plan === 's3q') return (['loopT', 'd20'] as const).map((rtt) => ({ cell: c(rtt, 'm0-fast', 'standalone', true), arms: arms('s3q', ['rtt-aware', chosenVariant()]), fracs: [], runs: 3, pauseMs: 2500 }));
  // attribution after the s3 traces were read (post hoc, outside protocol.json and the rule; predictions in results/s3x-predictions.json, committed before the first run): the cells and load points
  // where rtt-aware showed p99.9 above 400 ms behind PgBouncer, at the open rates of plan s3 (T* from s3), no closed-loop runs. fixed:3 imposes the depth rtt-aware settled at, fixed:16 and the
  // floored policy lift it.
  if (plan === 's3x') return [{ cell: c('loop', 'm0-fast', 'standalone', true), arms: arms('s3x', ['rtt-aware', 'fixed:3', 'fixed:16', 'rtt-aware:128:min16']), fracs: [0.8], tstarFrom: 's3', noClosed: true },
    { cell: c('loopT', 'm0-fast', 'standalone', true), arms: arms('s3x', ['rtt-aware', 'fixed:3', 'fixed:16', 'rtt-aware:128:min16']), fracs: [0.5, 0.8], tstarFrom: 's3', noClosed: true }];
  return PLANS[plan];
};

// The error-injection correctness pass (1% of fast statements divide by zero; the error must reach only the statement that raised it): every config, loopback and
// 19.5 ms, standalone statements and pipelines of 8, sharing on, one run each, open loop at a fixed rate. The unique-id check also runs in every run of every other plan.
export const CORRECT_CONFIGS = ['rtt-aware', ...VARIANTS];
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
  const cells = plan === 'correct' ? [] : planCells(plan); if (!cells) throw new Error(`plans: ${Object.keys(PLANS).join(', ')}, s3, s3x, s3q, correct`);
  const frozen = checkFreeze(); console.log(`freeze ok: rules ${frozen.rulesSha256.slice(0, 12)}, protocol ${frozen.protocolSha256.slice(0, 12)}, frozen at ${frozen.frozenAt}`);
  const file = RAW + `${plan}.jsonl`;
  const lines = loadLines(file);
  loadProxyConfig();
  const need = new Set(plan === 'correct' ? ['d20'] : cells.filter((p) => p.cell.rtt !== 'loop').map((p) => p.cell.rtt as string));
  const traced = plan === 's3' || plan === 's3x'; // the depth trace of the proxy, plans behind PgBouncer only (s2 runs the proxy as FS-05b did)
  startProxies([...need], traced);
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
      (r as any).attempt = attempt; (r as any).epoch = [t0, Date.now()]; (r as any).freeze = frozen.rulesSha256.slice(0, 12);
      appendFileSync(file, JSON.stringify(r) + '\n'); (lines.get(k) ?? lines.set(k, []).get(k)!).push(r);
      console.log(`${spec.label} ${cellId(spec.cell)} ${spec.config} ${loadId(spec.load)} run${spec.run} try${attempt}: ${r.ok ? `thr=${r.thr.toFixed(0)} p999=${r.fastP999.toFixed(2)} slowP99=${r.slowP99.toFixed(1)} cpu=${r.cpuUsPerStmt.toFixed(1)}us util=${r.util.toFixed(2)}${r.overloaded ? ' OVERLOADED' : ''} defects=${JSON.stringify(r.defects)}` : 'FAILED ' + r.error}`);
      if (timedOut) { console.log('watchdog fired: leaving the process so that the supervisor restarts it with clean connections'); process.exit(3); }
      if (!r.ok) await sleep(1000);
      else if (pause) await sleep(pause);
    }
    return lines.get(k)!.find((x) => x.ok);
  };
  if (plan === 'correct') for (const { cell, rate } of CORRECT) for (const config of CORRECT_CONFIGS)
    await exec({ cell, config, label: 'correct', errRate: 0.01, run: 0, load: { kind: 'open', rate, frac: 0.5, seconds: 6 } });
  for (const pc of cells) {
    if (filter && !cellId(pc.cell).includes(filter)) continue;
    const med: number[] = [];
    pause = pc.pauseMs ?? 0;
    const N = pc.runs ?? 5;
    if (!pc.noClosed) for (let run = 0; run < N; run++) for (const a of pc.arms) await exec({ cell: pc.cell, config: a.config, label: a.label, load: { kind: 'closed', n: 2048 }, run, trace: traced });
    for (const a of pc.arms) { const t = agg(Array.from({ length: N }, (_, i) => lines.get(runKey({ cell: pc.cell, config: a.config, label: a.label, load: { kind: 'closed', n: 2048 }, run: i }))?.find((x) => x.ok)?.thr ?? NaN)).med; if (Number.isFinite(t)) med.push(t); }
    let tstar = Math.max(...med);
    if (pc.tstarFrom) { const ls = loadLines(RAW + `${pc.tstarFrom}.jsonl`); const m = new Map<string, number[]>(); for (const [, att] of ls) { const r = att.find((x) => x.ok); if (r && cellId(r.spec.cell) === cellId(pc.cell) && r.spec.load.kind === 'closed') (m.get(r.spec.config) ?? m.set(r.spec.config, []).get(r.spec.config)!).push(r.thr); } tstar = Math.max(...[...m.values()].map((v) => agg(v).med)); }
    if (!pc.fracs.length) continue;
    console.log(`${cellId(pc.cell)} T*=${tstar.toFixed(0)} (stmts per unit ${stmtsPerUnit(pc.cell.shape)})`);
    for (const frac of pc.fracs) for (let run = 0; run < N; run++) for (const a of pc.arms)
      await exec({ cell: pc.cell, config: a.config, label: a.label, load: { kind: 'open', rate: Math.round(frac * tstar), frac, fastTarget: pc.fastTarget }, run, trace: traced });
  }
  stopProxies(); process.exit(0);
}
if (import.meta.main) await runPlan(process.argv[2] ?? '', process.argv[3]);
