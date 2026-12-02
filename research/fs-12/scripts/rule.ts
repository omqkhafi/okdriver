// Applies rules.json to the committed run files. `evaluate` is pure so rule-toy.ts can drive it with invented numbers.
// Usage: node rule.ts [prefix]    (reads ../rules.json and ../results/<prefix>.<runtime>.json, prefix defaults to run; prints the verdict as JSON)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { median, nullGap } from './lib/stats.ts';

export interface ImplData { name: string; kind: string; status: string; medianA?: number; medianB?: number; A?: number[]; B?: number[]; timerRatio?: number }
export interface CellData { workload: string; impls: ImplData[] }
export interface RunData { runtime: string; cells: Record<string, CellData> }
export interface Rules {
  ship_runtimes: string[];
  workloads: Record<string, { cells: string[]; js_candidates?: string[]; accelerator_candidates?: string[]; reported_only_candidates?: string[]; named_for_rule: boolean }>;
  rule: { threshold: number };
  protocol: { runs_per_series: number };
}

export interface RuntimeVerdict {
  runtime: string;
  qualifies: boolean;
  reasons: string[];
  bestJs?: { name: string; medianNs: number; nullGap: number };
  bestAcc?: { name: string; medianNs: number; nullGap: number };
  gain?: number;
  throughputGain?: number;
  /** Sensitivity only: the gain after dividing each median by its timer ratio (in-runtime time over driver wall time), which adds back time that fell between timed runs, such as deferred GC. */
  adjustedGain?: number;
  floor?: number;
}
export interface CellVerdict { cell: string; qualifies: boolean; runtimes: RuntimeVerdict[]; qualifyingRuntimes: string[]; passesWithThroughputReading: boolean }
export interface Verdict { workloads: Record<string, { named: boolean; qualifyingCells: string[]; acceleratorProposed: boolean; cells: CellVerdict[] }> }

const usable = (i: ImplData | undefined) => !!i && i.status === 'ok' && !!i.A && !!i.B && i.A.length > 0 && i.B.length > 0;
const med = (i: ImplData) => median(i.A!); // always from the per-run rows, never from a stored median

export function judgeRuntime(rules: Rules, workload: string, cell: string, run: RunData | undefined, runtime: string): RuntimeVerdict {
  const w = rules.workloads[workload]!;
  if (!run) return { runtime, qualifies: false, reasons: ['no run file for this runtime: not qualified'] };
  const c = run.cells[cell];
  if (!c) return { runtime, qualifies: false, reasons: ['cell missing in run file: not qualified'] };
  const js = c.impls.filter((i) => (w.js_candidates ?? []).includes(i.name) && usable(i));
  const acc = c.impls.filter((i) => (w.accelerator_candidates ?? []).includes(i.name) && usable(i));
  const reasons: string[] = [];
  for (const i of c.impls) if ((w.accelerator_candidates ?? []).includes(i.name) && i.status === 'unequal') reasons.push(`${i.name} failed the equality gate and was excluded`);
  if (!js.length) return { runtime, qualifies: false, reasons: [...reasons, 'no usable JS candidate'] };
  if (!acc.length) return { runtime, qualifies: false, reasons: [...reasons, 'no usable accelerator candidate'] };
  const best = (xs: ImplData[]) => xs.reduce((a, b) => (med(b) < med(a) ? b : a));
  const bj = best(js), ba = best(acc);
  const jn = nullGap(bj.A!, bj.B!), an = nullGap(ba.A!, ba.B!);
  const gain = 1 - med(ba) / med(bj);
  const floor = Math.max(0.05, 2 * Math.max(jn, an));
  const throughputGain = med(bj) / med(ba) - 1;
  const adjustedGain = 1 - (med(ba) / (ba.timerRatio ?? 1)) / (med(bj) / (bj.timerRatio ?? 1));
  const okThreshold = gain >= rules.rule.threshold;
  const okFloor = gain > floor;
  if (!okThreshold) reasons.push(`gain ${(gain * 100).toFixed(1)}% is below ${(rules.rule.threshold * 100).toFixed(0)}%`);
  if (!okFloor) reasons.push(`gain ${(gain * 100).toFixed(1)}% is not outside the noise floor ${(floor * 100).toFixed(1)}%`);
  return {
    runtime, qualifies: okThreshold && okFloor, reasons,
    bestJs: { name: bj.name, medianNs: med(bj), nullGap: jn }, bestAcc: { name: ba.name, medianNs: med(ba), nullGap: an },
    gain, throughputGain, adjustedGain, floor,
  };
}

export function evaluate(rules: Rules, runs: Record<string, RunData>): Verdict {
  const out: Verdict = { workloads: {} };
  for (const [w, def] of Object.entries(rules.workloads)) {
    if (!def.named_for_rule) continue;
    const cells: CellVerdict[] = [];
    for (const cell of def.cells) {
      const runtimes = rules.ship_runtimes.map((rt) => judgeRuntime(rules, w, cell, runs[rt], rt));
      const withThroughput = runtimes.every((r) => r.floor !== undefined && r.throughputGain! >= rules.rule.threshold && r.throughputGain! > r.floor!);
      cells.push({ cell, qualifies: runtimes.every((r) => r.qualifies), runtimes, qualifyingRuntimes: runtimes.filter((r) => r.qualifies).map((r) => r.runtime), passesWithThroughputReading: withThroughput });
    }
    const q = cells.filter((c) => c.qualifies).map((c) => c.cell);
    out.workloads[w] = { named: true, qualifyingCells: q, acceleratorProposed: q.length > 0, cells };
  }
  return out;
}

/** The planted fault: the same rule with and without the equality gate. */
export function plantedCheck(rules: Rules, run: RunData, cell: string): { gated: RuntimeVerdict; gateIgnored: RuntimeVerdict } {
  const mk = (ignoreGate: boolean) => {
    const copy: RunData = JSON.parse(JSON.stringify(run));
    for (const i of copy.cells[cell]!.impls) {
      if (i.name === 'planted-skip' && ignoreGate && i.A) i.status = 'ok';
    }
    const r2: Rules = JSON.parse(JSON.stringify(rules));
    r2.workloads['W1']!.accelerator_candidates = ['planted-skip'];
    return judgeRuntime(r2, 'W1', cell, copy, run.runtime);
  };
  return { gated: mk(false), gateIgnored: mk(true) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const raw = fs.readFileSync(path.join(root, 'rules.json'));
  const rules = JSON.parse(raw.toString()) as Rules;
  const runs: Record<string, RunData> = {};
  for (const rt of rules.ship_runtimes) {
    const f = path.join(root, 'results', `${process.argv[2] ?? 'run'}.${rt}.json`);
    if (fs.existsSync(f)) runs[rt] = JSON.parse(fs.readFileSync(f, 'utf8')) as RunData;
  }
  const v = evaluate(rules, runs);
  const planted: Record<string, unknown> = {};
  for (const rt of rules.ship_runtimes) {
    const f = path.join(root, 'results', `planted.${rt}.json`);
    if (!fs.existsSync(f)) continue;
    const pr = JSON.parse(fs.readFileSync(f, 'utf8')) as RunData;
    planted[rt] = Object.fromEntries(Object.keys(pr.cells).map((c) => [c, plantedCheck(rules, pr, c)]));
  }
  void median;
  console.log(JSON.stringify({ rulesSha256: crypto.createHash('sha256').update(raw).digest('hex'), runtimesPresent: Object.keys(runs), verdict: v, planted }, null, 1));
}
