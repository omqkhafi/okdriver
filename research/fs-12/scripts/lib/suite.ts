// The runtime-side service: the same code runs under Node, Bun and workerd. The driver (drive.ts) asks it to prepare a cell
// (equality gate), calibrate a batch size, run timed batches, and probe the runtime. Nothing here does statistics.
import type { Case, CellDef, Env, Group, Impl } from './types.ts';
import { attempt, deepEq, isThrown } from './eq.ts';
import { w1 } from './w1.ts';
import { w1x } from './w1x.ts';
import { w2 } from './w2.ts';
import { w3groups } from './w3.ts';
import { w4 } from './w4.ts';
import { w5groups } from './w5.ts';
import { wbgroups } from './wb.ts';
import { Decoder } from './kernel.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyGroup = Group<any, any>;
export function allGroups(): AnyGroup[] {
  return [w1, w1x, w2, ...w3groups(), w4, ...w5groups(), ...wbgroups()] as AnyGroup[];
}
export interface CellRef { group: AnyGroup; cell: CellDef<unknown> }
let cells: Map<string, CellRef> | null = null;
export function cellMap(): Map<string, CellRef> {
  if (cells) return cells;
  cells = new Map();
  for (const g of allGroups()) for (const c of g.cells()) cells.set(c.id, { group: g, cell: c as CellDef<unknown> });
  return cells;
}

export type Status = 'ok' | 'unequal' | 'unavailable' | 'refused';
export interface ImplStatus { name: string; kind: string; note: string; status: Status; detail: string; cases: number; failed: number }
interface Made { fn: ((i: unknown) => unknown) | null; reason: string }
const made = new Map<string, Map<string, Made>>();
function fnsOf(env: Env, g: AnyGroup): Map<string, Made> {
  let m = made.get(g.id);
  if (m) return m;
  m = new Map();
  for (const impl of g.impls as Impl<unknown, unknown>[]) {
    try {
      const f = impl.make(env);
      m.set(impl.name, typeof f === 'function' ? { fn: f, reason: '' } : { fn: null, reason: f });
    } catch (e) {
      m.set(impl.name, { fn: null, reason: 'make threw: ' + (e instanceof Error ? e.message : String(e)) });
    }
  }
  made.set(g.id, m);
  return m;
}

const prepared = new Map<string, ImplStatus[]>();
/** The equality gate: every implementation against the reference on every case of the group and on the cell's own input. */
export function prep(env: Env, cellId: string): { cell: string; group: string; ops: number; opsUnit: string; desc: string; cases: number; oracle: { checked: number; failed: number; failedCases: string[] }; impls: ImplStatus[] } {
  const ref = cellMap().get(cellId);
  if (!ref) throw new Error('no such cell ' + cellId);
  const { group: g, cell } = ref;
  const fns = fnsOf(env, g);
  const refImpl = (g.impls as Impl<unknown, unknown>[]).find((i) => i.kind === 'ref')!;
  const refFn = fns.get(refImpl.name)!.fn!;
  const cases: Case<unknown>[] = [...(g.cases() as Case<unknown>[]), { name: 'cell:' + cellId, input: cell.input }];
  const refOuts = cases.map((c) => attempt(refFn, c.input));
  const oracle = { checked: 0, failed: 0, failedCases: [] as string[] };
  if (g.oracle) cases.forEach((c, k) => { const e = g.oracle!(c.input); if (e === undefined) return; oracle.checked++; if (!deepEq(refOuts[k], e, true)) { oracle.failed++; oracle.failedCases.push(c.name); } });
  const out: ImplStatus[] = [];
  for (const impl of g.impls as Impl<unknown, unknown>[]) {
    const mk = fns.get(impl.name)!;
    const base = { name: impl.name, kind: impl.kind, note: impl.note ?? '', cases: cases.length };
    if (!mk.fn) { out.push({ ...base, status: 'unavailable', detail: mk.reason, failed: 0 }); continue; }
    if (impl.kind === 'ref') { out.push({ ...base, status: 'ok', detail: 'reference', failed: 0 }); continue; }
    let failed = 0;
    const bad: string[] = [];
    let refused = '';
    for (let k = 0; k < cases.length; k++) {
      const o = attempt(mk.fn, cases[k]!.input);
      const eq = impl.equalTo ? impl.equalTo(refOuts[k], o) : deepEq(refOuts[k], o, true);
      if (!eq) { failed++; if (bad.length < 3) bad.push(cases[k]!.name); }
      if (k === cases.length - 1 && isThrown(o) && !isThrown(refOuts[k])) refused = o.__error;
    }
    if (failed) out.push({ ...base, status: 'unequal', detail: 'differs on ' + failed + ' of ' + cases.length + ': ' + bad.join(', '), failed });
    else if (refused) out.push({ ...base, status: 'refused', detail: 'equal on every case; refuses this cell input: ' + refused, failed: 0 });
    else out.push({ ...base, status: 'ok', detail: 'equal on ' + cases.length + ' of ' + cases.length, failed: 0 });
  }
  prepared.set(cellId, out);
  return { cell: cellId, group: g.id, ops: cell.ops, opsUnit: cell.opsUnit, desc: cell.desc, cases: cases.length, oracle, impls: out };
}

// ---------------------------------------------------------------- timing
type Runner = (n: number) => number;
const runners = new Map<string, Runner>();
function runnerOf(env: Env, cellId: string, implName: string, force: boolean): Runner {
  const key = cellId + '|' + implName;
  let r = runners.get(key);
  if (r) return r;
  const ref = cellMap().get(cellId)!;
  const fn = fnsOf(env, ref.group).get(implName)?.fn;
  if (!fn) throw new Error(`${implName} is unavailable on this runtime`);
  const st = prepared.get(cellId)?.find((s) => s.name === implName);
  if (!force && (!st || (st.status !== 'ok'))) throw new Error(`${implName} did not pass the equality gate for ${cellId} (${st?.status})`);
  const input = ref.cell.input;
  const sink = ref.group.sink;
  const held: unknown[] = [0, 0, 0, 0];
  r = (n: number) => {
    let acc = 0;
    for (let i = 0; i < n; i++) { const o = fn(input); held[i & 3] = o; acc ^= sink(o); }
    return acc;
  };
  runners.set(key, r);
  return r;
}
let sinkAll = 0;
let cpuOk = true; // workerd has a process object whose cpuUsage throws
const cpuUs = (): number | null => {
  if (!cpuOk) return null;
  const p = (globalThis as { process?: { cpuUsage?: () => { user: number; system: number } } }).process;
  if (!p || typeof p.cpuUsage !== 'function') { cpuOk = false; return null; }
  try { const u = p.cpuUsage(); return u.user + u.system; } catch { cpuOk = false; return null; }
};
export function timed(env: Env, cellId: string, implName: string, n: number, force = false): { ms: number; cpuUs: number | null } {
  const r = runnerOf(env, cellId, implName, force);
  const c0 = cpuUs();
  const t0 = performance.now();
  sinkAll ^= r(n);
  const t1 = performance.now();
  const c1 = cpuUs();
  return { ms: t1 - t0, cpuUs: c0 === null || c1 === null ? null : c1 - c0 };
}
/** Double from 1 until a run takes at least 20 ms, then scale to the target. The result is a fixed count for the series. */
export function calibrate(env: Env, cellId: string, implName: string, targetMs: number, force = false): { n: number; ms: number } {
  let n = 1;
  let t = timed(env, cellId, implName, n, force).ms;
  while (t < 20) {
    const next = t < 0.01 ? n * 64 : Math.min(n * 64, Math.max(n * 2, Math.ceil((n * 25) / t)));
    n = next;
    t = timed(env, cellId, implName, n, force).ms;
  }
  const n2 = Math.max(1, Math.round((n * targetMs) / t));
  const t2 = timed(env, cellId, implName, n2, force).ms;
  return { n: n2, ms: t2 };
}

// ---------------------------------------------------------------- retained memory
interface G { gc?: () => void; Bun?: { gc(sync: boolean): void }; process?: { memoryUsage(): { heapUsed: number; external: number; arrayBuffers: number } } }
export function retained(env: Env, cellId: string, implName: string): { bytesPerOp: number | null; note: string } {
  const g = globalThis as unknown as G;
  const gc = g.Bun ? () => g.Bun!.gc(true) : g.gc;
  if (!gc || !g.process?.memoryUsage) return { bytesPerOp: null, note: 'heap size and gc are not readable on this runtime' };
  const ref = cellMap().get(cellId)!;
  const fn = fnsOf(env, ref.group).get(implName)?.fn;
  if (!fn) return { bytesPerOp: null, note: 'unavailable' };
  const used = () => { const m = g.process!.memoryUsage(); return m.heapUsed + m.external; };
  const input = ref.cell.input;
  const ops = ref.cell.ops;
  gc(); gc();
  const b0 = used();
  const keep: unknown[] = [fn(input)];
  gc(); gc();
  const one = Math.max(1, used() - b0);
  const reps = Math.max(1, Math.min(Math.ceil(20000 / ops), Math.floor(48e6 / one)));
  keep.length = 0;
  gc(); gc();
  const base = used();
  for (let i = 0; i < reps; i++) keep.push(fn(input));
  gc(); gc();
  const after = used();
  const bytes = (after - base) / (reps * ops);
  keep.length = 0;
  return { bytesPerOp: Math.round(bytes * 10) / 10, note: `${reps} calls kept, heapUsed + external after full gc` };
}

// ---------------------------------------------------------------- probes and one-time costs
export async function probes(env: Env): Promise<Record<string, string>> {
  const p: Record<string, string> = {};
  const t = (name: string, f: () => unknown) => { try { p[name] = 'ok: ' + String(f()); } catch (e) { p[name] = 'refused: ' + (e instanceof Error ? e.name + ': ' + e.message : String(e)); } };
  t('eval', () => (0, eval)('1+1'));
  t('new Function', () => new Function('a', 'return a + 1')(1));
  t('Buffer', () => typeof (globalThis as { Buffer?: unknown }).Buffer);
  t('Buffer.utf8Slice', () => typeof (Uint8Array.prototype as { utf8Slice?: unknown }).utf8Slice === 'undefined' && typeof (globalThis as { Buffer?: { prototype: { utf8Slice?: unknown } } }).Buffer?.prototype.utf8Slice);
  t('TextDecoder latin1', () => new TextDecoder('latin1').decode(new Uint8Array([65])));
  t('BigInt64Array', () => typeof BigInt64Array);
  t('WebAssembly.Module(bytes)', () => { if (!env.wasmBytes) throw new Error('no bytes on this runtime'); return new WebAssembly.Module(env.wasmBytes as BufferSource) instanceof WebAssembly.Module; });
  try { await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); p['WebAssembly.compile(bytes)'] = 'ok'; } catch (e) { p['WebAssembly.compile(bytes)'] = 'refused: ' + String(e instanceof Error ? e.message : e); }
  t('instantiate bound module', () => { if (!env.wasm) throw new Error('no module'); return typeof new WebAssembly.Instance(env.wasm, {}).exports; });
  t('SIMD in module', () => (env.wasm ? 'module loaded (built with -msimd128 -mbulk-memory)' : 'no module'));
  return p;
}
/** One-time costs in milliseconds. `first` is the first 15 single shots (cold, and quantised where the timer is coarse, as on workerd); `batchMean` is the mean over a batch of at least 50 ms, so it resolves what a coarse timer cannot. */
export function oneTime(env: Env): Record<string, { first: number[]; batchMean: number } | string> {
  const out: Record<string, { first: number[]; batchMean: number } | string> = {};
  const rep = (f: () => void) => {
    const first: number[] = [];
    for (let i = 0; i < 15; i++) { const t0 = performance.now(); f(); first.push(Math.round((performance.now() - t0) * 1000) / 1000); }
    let n = 1, t = 0;
    for (;;) { const t0 = performance.now(); for (let i = 0; i < n; i++) f(); t = performance.now() - t0; if (t >= 50) break; n *= 2; }
    return { first, batchMean: Number((t / n).toPrecision(3)) };
  };
  if (env.wasmBytes) { try { out['compile(bytes)'] = rep(() => { new WebAssembly.Module(env.wasmBytes as BufferSource); }); } catch (e) { out['compile(bytes)'] = 'refused: ' + String(e); } }
  else out['compile(bytes)'] = 'not applicable: no bytes on this runtime (the module is bound at deploy time)';
  if (env.wasm) {
    out['instantiate(module)'] = rep(() => { new WebAssembly.Instance(env.wasm!, {}); });
    out['instantiate + first decode of 1000 rows'] = rep(() => { const d = new Decoder(env.wasm!); const inp = cellMap().get('W1-n1000-m4')!.cell.input as import('./w1.ts').W1In; d.decode(inp.buf, inp.ncols, inp.types, true); });
  }
  if (env.hasFunction) out['Function source generation (W4 shape, m=4)'] = rep(() => { new Function('cols', 'n', 'const out=new Array(n);for(let r=0;r<n;r++)out[r]={id:cols[0][r],big:cols[1][r],name:cols[2][r],ts:cols[3][r]};return out;'); });
  else out['Function source generation (W4 shape, m=4)'] = 'refused';
  return out;
}
export function cellList() {
  return [...cellMap().values()].map(({ group, cell }) => ({ id: cell.id, group: group.id, workload: group.workload, ops: cell.ops, opsUnit: cell.opsUnit, desc: cell.desc, impls: (group.impls as Impl<unknown, unknown>[]).map((i) => ({ name: i.name, kind: i.kind })) }));
}
export function sinkValue() { return sinkAll; }
