// The frozen rule (rules.json) as code. Pure functions over run results; exercised on invented numbers by rule-toy.ts and applied to the real runs by rule.ts.
import { median, nullGap } from './stats.ts';

export interface ImplRun { name: string; backend: string; variant: string; status: string; A?: number[]; B?: number[] }
export interface CellRun { impls: ImplRun[] }
export interface RunFile { runtime: string; canGenerateInRequest: boolean; cells: Record<string, CellRun> }
export const MIN_EFFECT = 0.10;
export const FLOOR_MIN = 0.05;
const EPS = 1e-9;

export interface Cmp { x: number; y: number; gain: number; floor: number; xWins: boolean; yWins: boolean; gapX: number; gapY: number }
/** One pass: X against Y. gain = 1 - X/Y (time reduction of X); Y wins when 1 - Y/X clears the same bars. */
export function cmpPass(x: ImplRun, y: ImplRun): Cmp | null {
  if (x.status !== 'ok' || y.status !== 'ok' || !x.A || !y.A || !x.B || !y.B) return null;
  const mx = median(x.A), my = median(y.A);
  const gapX = nullGap(x.A, x.B), gapY = nullGap(y.A, y.B);
  const floor = Math.max(FLOOR_MIN, 2 * Math.max(gapX, gapY));
  const gain = 1 - mx / my;
  const gainY = 1 - my / mx;
  return { x: mx, y: my, gain, floor, gapX, gapY, xWins: gain >= MIN_EFFECT - EPS && gain > floor, yWins: gainY >= MIN_EFFECT - EPS && gainY > floor };
}
export type Verdict = 'X' | 'Y' | 'none' | 'unconfirmed' | 'contradicted' | 'n/a';
export interface Pair { verdict: Verdict; main: Cmp | null; repeat: Cmp | null }
/** Both passes must agree; a missing or unequal candidate in either pass makes the pair n/a. */
export function pairVerdict(xm: ImplRun | undefined, ym: ImplRun | undefined, xr: ImplRun | undefined, yr: ImplRun | undefined): Pair {
  const main = xm && ym ? cmpPass(xm, ym) : null;
  const repeat = xr && yr ? cmpPass(xr, yr) : null;
  if (!main || !repeat) return { verdict: 'n/a', main, repeat };
  const side = (c: Cmp) => (c.xWins ? 'X' : c.yWins ? 'Y' : 'none');
  const a = side(main), b = side(repeat);
  let verdict: Verdict;
  if (a === b) verdict = a;
  else if (a === 'none' || b === 'none') verdict = 'unconfirmed';
  else verdict = 'contradicted';
  return { verdict, main, repeat };
}

const find = (r: RunFile | undefined, cell: string, name: string) => r?.cells[cell]?.impls.find((i) => i.name === name);

export type Class = 'binary' | 'text-wins' | 'none' | 'no-data';
export interface FormatResult { cell: string; perRuntime: Record<string, { cls: Class; pairs: { backend: string; pair: Pair }[] }>; offerBinary: boolean }
/** R1: binary against text per back end; a class per runtime; the type is offered in binary iff every ship runtime says binary. */
export function ruleFormat(cell: string, runtimes: string[], main: Record<string, RunFile>, rep: Record<string, RunFile>, backends = ['interp', 'jit', 'aot']): FormatResult {
  const perRuntime: FormatResult['perRuntime'] = {};
  for (const rt of runtimes) {
    const pairs = backends.map((b) => ({ backend: b, pair: pairVerdict(find(main[rt], cell, `${b}-binary`), find(main[rt], cell, `${b}-text`), find(rep[rt], cell, `${b}-binary`), find(rep[rt], cell, `${b}-text`)) })).filter((p) => p.pair.verdict !== 'n/a');
    let cls: Class = 'none';
    if (pairs.length === 0) cls = 'no-data';
    else if (pairs.every((p) => p.pair.verdict === 'X')) cls = 'binary';
    else if (pairs.every((p) => p.pair.verdict === 'Y')) cls = 'text-wins';
    perRuntime[rt] = { cls, pairs };
  }
  return { cell, perRuntime, offerBinary: runtimes.every((rt) => perRuntime[rt]!.cls === 'binary') };
}

export type Strategy = 'roadmap' | 'aot' | 'interp';
export interface UnitOutcome { cell: string; variant: string; backend: string; loses: string[]; beatsInterp: boolean | null }
export interface BackendResult {
  runtime: string; strategy: Strategy; backend: string; units: number; losses: number; classification: 'supported' | 'supported with named exceptions' | 'not supported';
  lossUnits: UnitOutcome[]; beatsInterp: number; comparableToInterp: number; codegenJustified: boolean | null;
  jitVsAot: { jitWins: number; aotWins: number; unconfirmed: number; none: number; contradicted: number; na: number };
}
export const classify = (losses: number): BackendResult['classification'] => (losses === 0 ? 'supported' : losses <= 3 ? 'supported with named exceptions' : 'not supported');
/** R2: per runtime and strategy, over all (cell, variant) units. */
export function ruleBackend(rt: string, strategy: Strategy, main: RunFile, rep: RunFile, cellIds: string[], variants = ['text', 'binary']): BackendResult {
  const backend = strategy === 'aot' ? 'aot' : strategy === 'interp' ? 'interp' : main.canGenerateInRequest ? 'jit' : 'aot';
  const others = ['interp', 'jit', 'aot'].filter((b) => b !== backend);
  const lossUnits: UnitOutcome[] = [];
  let units = 0, beats = 0, comparable = 0;
  const jv = { jitWins: 0, aotWins: 0, unconfirmed: 0, none: 0, contradicted: 0, na: 0 };
  for (const cell of cellIds) for (const v of variants) {
    units++;
    const loses: string[] = [];
    for (const o of others) {
      const p = pairVerdict(find(main, cell, `${o}-${v}`), find(main, cell, `${backend}-${v}`), find(rep, cell, `${o}-${v}`), find(rep, cell, `${backend}-${v}`));
      if (p.verdict === 'X') loses.push(o);
    }
    if (loses.length) lossUnits.push({ cell, variant: v, backend, loses, beatsInterp: null });
    if (backend !== 'interp') {
      const pi = pairVerdict(find(main, cell, `${backend}-${v}`), find(main, cell, `interp-${v}`), find(rep, cell, `${backend}-${v}`), find(rep, cell, `interp-${v}`));
      if (pi.verdict !== 'n/a') { comparable++; if (pi.verdict === 'X') beats++; }
    }
    const pj = pairVerdict(find(main, cell, `jit-${v}`), find(main, cell, `aot-${v}`), find(rep, cell, `jit-${v}`), find(rep, cell, `aot-${v}`));
    if (pj.verdict === 'X') jv.jitWins++; else if (pj.verdict === 'Y') jv.aotWins++; else if (pj.verdict === 'unconfirmed') jv.unconfirmed++; else if (pj.verdict === 'none') jv.none++; else if (pj.verdict === 'contradicted') jv.contradicted++; else jv.na++;
  }
  return { runtime: rt, strategy, backend, units, losses: lossUnits.length, classification: classify(lossUnits.length), lossUnits, beatsInterp: beats, comparableToInterp: comparable, codegenJustified: backend === 'interp' ? null : beats / units >= 0.8 - EPS, jitVsAot: jv };
}
