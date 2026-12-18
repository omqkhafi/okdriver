// Copied from research/fs-05c, which copied research/fs-05b and added results/run-times.json (first and last attempt of every plan, for the freeze check) and the plans mc and s3q.
// work/raw/<plan>.jsonl (every attempt, with traces; ignored) -> results/runs.jsonl (one terse array per run, committed).
// A run spec that failed `didNotFinish.attempts` times without a finished run is a did-not-finish run (rules.json).
// bun scripts/export-runs.ts <plan>...      (default: every plan that has a raw file; the other plans' lines in runs.jsonl are kept)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { FIELDS, toArray, type TRun } from './results.ts';
import { cellId, loadId, RAW } from './real/run-real.ts';
import { loadLines, ATTEMPTS } from './real/driver.ts';

const ROOT = new URL('../', import.meta.url).pathname;
const out = ROOT + 'results/runs.jsonl';
const num = (x: number) => (Number.isFinite(x) ? Number(x.toPrecision(5)) : null);
export function terse(plan: string): TRun[] {
  const rows: TRun[] = [];
  for (const [, attempts] of loadLines(RAW + `${plan}.jsonl`)) {
    const ok = attempts.find((a) => a.ok);
    const spec = (ok ?? attempts[0]!).spec;
    const base = { l: spec.label ?? '', c: cellId(spec.cell), k: spec.config, p: loadId(spec.load), r: spec.run, rate: spec.load.kind === 'open' ? spec.load.rate : undefined };
    if (ok) {
      const slow = ok.nSlow > 0;
      rows.push({ ...base, thr: spec.load.kind === 'closed' ? num(ok.thr) : null, p999: spec.load.kind === 'open' ? num(ok.fastP999) : null, sp99: spec.load.kind === 'open' && slow ? num(ok.slowP99) : null, cpu: num(ok.cpuUsPerStmt), util: num(ok.util) ?? 0, ov: ok.overloaded ? 1 : 0, nf: ok.nFast, fd: ok.nFastDone, ns: ok.nSlow, def: Object.values(ok.defects).reduce((a, b) => a + b, 0), pu: num(ok.proxyCpuUtil ?? 0) ?? 0, att: attempts.indexOf(ok) + 1, dnf: 0 });
    } else if (attempts.length >= ATTEMPTS) {
      rows.push({ ...base, thr: null, p999: null, sp99: null, cpu: null, util: 0, ov: 0, nf: 0, fd: 0, ns: 0, def: 0, pu: 0, att: attempts.length, dnf: 1 });
    }
  }
  return rows.sort((a, b) => (a.c + a.p + a.k + String(a.r).padStart(3, '0')).localeCompare(b.c + b.p + b.k + String(b.r).padStart(3, '0')));
}
/** The error-injection pass in numbers (committed as results/correctness.json). */
export function correctness() {
  const rows: any[] = [];
  for (const [, attempts] of loadLines(RAW + 'correct.jsonl')) {
    const ok = attempts.find((a) => a.ok); const spec = (ok ?? attempts[0]!).spec;
    rows.push({ cell: cellId(spec.cell), config: spec.config, finished: !!ok, completed: ok?.completed ?? 0, injectedErrorsDelivered: ok?.errorsSeen ?? 0, defects: ok?.defects ?? null });
  }
  const sum = (f: (r: any) => number) => rows.reduce((a, r) => a + f(r), 0);
  return { runs: rows.length, finished: rows.filter((r) => r.finished).length, statements: sum((r) => r.completed), injectedErrorsDelivered: sum((r) => r.injectedErrorsDelivered), defects: sum((r) => (r.defects ? Object.values(r.defects as Record<string, number>).reduce((a, b) => a + b, 0) : 0)), rows };
}
if (import.meta.main) {
  const plans = process.argv.slice(2);
  const have: Record<string, string> = {};
  if (existsSync(out)) for (const l of readFileSync(out, 'utf8').split('\n').slice(1)) if (l) { const a = JSON.parse(l); (have[a[0]] ??= '') ; have[a[0]] += l + '\n'; }
  const times: Record<string, { first: number; last: number }> = existsSync(ROOT + 'results/run-times.json') ? JSON.parse(readFileSync(ROOT + 'results/run-times.json', 'utf8')) : {};
  for (const plan of plans.length ? plans : ['null', 'mc', 's2', 's3', 's3q', 'correct']) {
    if (!existsSync(RAW + `${plan}.jsonl`)) continue;
    const rows = terse(plan);
    const ep = [...loadLines(RAW + `${plan}.jsonl`).values()].flat().map((r: any) => r.epoch as number[]).filter(Boolean); if (ep.length) times[plan] = { first: Math.min(...ep.map((e) => e[0]!)), last: Math.max(...ep.map((e) => e[1]!)) };
    for (const r of rows) delete have[r.l];
    const byLabel = new Map<string, TRun[]>(); for (const r of rows) (byLabel.get(r.l) ?? byLabel.set(r.l, []).get(r.l)!).push(r);
    for (const [l, rs] of byLabel) have[l] = rs.map((r) => JSON.stringify(toArray(r))).join('\n') + '\n';
    console.log(plan, rows.length, 'runs');
  }
  writeFileSync(ROOT + 'results/run-times.json', JSON.stringify(times, null, 1) + '\n');
  if (existsSync(RAW + 'correct.jsonl')) writeFileSync(ROOT + 'results/correctness.json', JSON.stringify(correctness()) + '\n');
  writeFileSync(out, JSON.stringify(FIELDS) + '\n' + Object.keys(have).sort().map((k) => have[k]).join(''));
}
void cellId;
