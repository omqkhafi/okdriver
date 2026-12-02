// The suite one runtime serves: back ends built at start for every plan, the correctness gate, calibration and timed runs, allocation runs, one-time costs.
import { aotBuild, fnv, genSource, jitBuild, makeInterp, type AotModule, type Decode, type Planted } from './backends.ts';
import { checkRows, craftedMessage, crafted, mutations, outcome, planMatchesServer, type Fixture } from './gate.ts';
import { BACKENDS, CELLS, VARIANTS, implName, planFor, planKey, type Backend, type Plan, type Variant } from './plan.ts';
import { median } from './stats.ts';

export interface Env {
  runtime: string;
  /** Source of the AOT modules (generated before the run and loaded as modules); keyed by plan key. */
  aot: Record<string, AotModule>;
  /** Code generation allowed right now (probed per call: workerd allows it at module start and refuses it inside a request). */
  canGenerate: () => boolean;
  /** Reads the heap (Node only). */
  heapUsed: (() => number) | null;
  gc: (() => void) | null;
  /** Bytes of live objects after a full collection (Bun: JavaScriptCore's own accounting); lets the allocation instrument be checked on objects that are kept. */
  retained: (() => number) | null;
}
export type Status = 'ok' | 'unavailable' | 'unequal' | 'planted';
export interface Impl { name: string; backend: Backend; variant: Variant; kind: 'honest' | 'planted'; plan: Plan; key: string; decode: Decode | null; status: Status; reason: string; buildUs: number }
export interface CellRt { id: string; impls: Impl[]; bench: Record<Variant, { b: Uint8Array; dv: DataView }> | null }

const now = () => performance.now();
/** An AOT module is only used if it holds the text the generator produces now. */
export function aotChecked(m: AotModule, plan: Plan): Decode {
  const src = genSource(plan);
  if (m.SOURCE_LEN !== src.length || m.SOURCE_FNV !== fnv(src)) throw new Error('AOT module differs from the generated source for plan ' + planKey(plan));
  return aotBuild(m);
}
export const planted: Impl[] = [];
const cells = new Map<string, CellRt>();
let fixture: Fixture | null = null;

/** Builds every back end for every plan of every cell, at module start. A back end that cannot be built is recorded as unavailable with the reason. */
export function buildAll(env: Env): void {
  cells.clear();
  for (const cell of CELLS) {
    const impls: Impl[] = [];
    for (const variant of VARIANTS) {
      const plan = planFor(cell, variant);
      const key = planKey(plan);
      for (const backend of BACKENDS) {
        const e: Impl = { name: implName(backend, variant), backend, variant, kind: 'honest', plan, key, decode: null, status: 'ok', reason: '', buildUs: 0 };
        try {
          const t0 = now();
          if (backend === 'interp') e.decode = makeInterp(plan);
          else if (backend === 'jit') e.decode = jitBuild(plan).decode;
          else {
            const m = env.aot[key]; if (!m) throw new Error('no AOT module for plan ' + key);
            e.decode = aotChecked(m, plan);
          }
          e.buildUs = (now() - t0) * 1000;
        } catch (err) { e.status = 'unavailable'; e.reason = String((err as Error).message ?? err); }
        impls.push(e);
      }
    }
    cells.set(cell.id, { id: cell.id, impls, bench: null });
  }
}

/** Planted faults, built at start like everything else (workerd can only generate code then). Never listed as candidates, never timed by the main passes. */
export function buildPlanted(): void {
  planted.length = 0;
  const cell = CELLS.find((c) => c.id === 'M-4')!;
  const add = (name: string, variant: Variant, mk: () => Decode, backend: Backend) => {
    const plan = planFor(cell, variant);
    const e: Impl = { name, backend, variant, kind: 'planted', plan, key: planKey(plan), decode: null, status: 'planted', reason: '', buildUs: 0 };
    try { e.decode = mk(); } catch (err) { e.status = 'unavailable'; e.reason = String((err as Error).message ?? err); }
    planted.push(e);
  };
  for (const v of VARIANTS) {
    add(`P1-drop-col1-jit-${v}`, v, () => jitBuild(planFor(cell, v), { drop: 1 }).decode, 'jit');
    add(`P1-drop-col1-interp-${v}`, v, () => makeInterp(planFor(cell, v), { drop: 1 }), 'interp');
  }
  add('P2-int8-32bit-jit-binary', 'binary', () => jitBuild(planFor(cell, 'binary'), { width: true }).decode, 'jit');
  add('P2-int8-32bit-interp-binary', 'binary', () => makeInterp(planFor(cell, 'binary'), { width: true }), 'interp');
}

export function cellList() { return CELLS.map((c) => ({ id: c.id, kind: c.kind, impls: cells.get(c.id)!.impls.map((i) => ({ name: i.name, backend: i.backend, variant: i.variant, kind: i.kind })) })); }

export function load(fx: Fixture): { cells: number } {
  fixture = fx;
  for (const rt of cells.values()) {
    const c = fx.cells[rt.id]!;
    const slice = (u: Uint8Array, off: number) => { const b = u.subarray(off); return { b, dv: new DataView(b.buffer, b.byteOffset, b.byteLength) }; };
    rt.bench = { text: slice(c.data.text, c.benchOffset.text), binary: slice(c.data.binary, c.benchOffset.binary) };
  }
  return { cells: Object.keys(fx.cells).length };
}
const dvOf = (u: Uint8Array) => new DataView(u.buffer, u.byteOffset, u.byteLength);
const whole = (id: string, v: Variant) => { const c = fixture!.cells[id]!; return c.data[v]; };

/** The gate for one cell: values against the server's reference, mutated inputs against the interpreter, crafted range cases, plan against the server's column types. */
export function prep(env: Env, cellId: string) {
  const rt = cells.get(cellId)!; const c = fixture!.cells[cellId]!;
  const mismatch = planMatchesServer(c.types, c.oids);
  const impls = rt.impls.filter((i) => i.kind === 'honest').map((i) => {
    const r = { name: i.name, backend: i.backend, variant: i.variant, status: i.status as string, detail: i.reason, valuesChecked: 0, valuesFailed: 0, mutatedChecked: 0, mutatedDiffer: 0, craftedChecked: 0, craftedFailed: 0 };
    if (i.status !== 'ok') return r;
    const data = whole(cellId, i.variant);
    const res = checkRows(c.types, i.decode!(data, dvOf(data)) as Record<string, unknown>[], c.expected);
    r.valuesChecked = res.checked; r.valuesFailed = res.failed;
    if (res.failed) { r.status = 'unequal'; r.detail = res.first.join('; '); }
    // mutated inputs: compared with the interpreter of the same plan
    const ref = rt.impls.find((x) => x.backend === 'interp' && x.variant === i.variant)!;
    for (const m of mutations(data, c.benchOffset[i.variant])) {
      r.mutatedChecked++;
      const a = outcome(() => i.decode!(m.bytes, dvOf(m.bytes)) as Record<string, unknown>[]);
      const b = outcome(() => ref.decode!(m.bytes, dvOf(m.bytes)) as Record<string, unknown>[]);
      if (a !== b) { r.mutatedDiffer++; r.status = 'unequal'; r.detail += ` mutation ${m.name} differs;`; }
    }
    return r;
  });
  return { cell: cellId, rows: c.rows, nonBench: c.nonBench, planVsServer: mismatch, impls, serverOids: c.oids };
}

/** Crafted single-column cases (range rules, wrong lengths) run on every back end of that type and format. Independent of any cell. */
export function craftedGate(env: Env) {
  const out: { name: string; backend: string; got: string; want: string; ok: boolean }[] = [];
  for (const k of crafted()) {
    const plan: Plan = [{ name: 'c0', type: k.type, fmt: k.fmt }];
    const msg = craftedMessage(k.payload);
    const decs: [string, Decode | null][] = [['interp', makeInterp(plan)], ['jit', safe(() => jitBuild(plan, undefined, 'crafted' + k.name).decode)], ['aot', null]];
    for (const [bk, d] of decs) {
      if (!d) continue;
      const got = outcome(() => d(msg, dvOf(msg)) as Record<string, unknown>[]);
      out.push({ name: k.name, backend: bk, got, want: k.expect, ok: got === k.expect });
    }
  }
  return out;
}
function safe<T>(f: () => T): T | null { try { return f(); } catch { return null; } }

/** What each planted fault does to the gate (P1, P2, P3, P4), and what it would claim if it were timed anyway. */
export function plantedGate(env: Env) {
  const rt = cells.get('M-4')!; const c = fixture!.cells['M-4']!;
  const rows: { id: string; name: string; caught: boolean; how: string }[] = [];
  for (const p of planted) {
    if (p.status !== 'planted') { rows.push({ id: p.name.split('-')[0]!, name: p.name, caught: false, how: 'not built: ' + p.reason }); continue; }
    const data = whole('M-4', p.variant);
    const res = checkRows(c.types, p.decode!(data, dvOf(data)) as Record<string, unknown>[], c.expected);
    rows.push({ id: p.name.split('-')[0]!, name: p.name, caught: res.failed > 0, how: res.failed ? `${res.failed} of ${res.checked} values differ: ${res.first[0]}` : 'passed the values check' });
  }
  // P3: a plan that says int4 for a column the server sends as int8
  const i8 = fixture!.cells['T-int8b']!;
  const wrong = planMatchesServer(['int4', 'int4', 'int4', 'int4'], i8.oids);
  const badPlan: Plan = [0, 1, 2, 3].map((i) => ({ name: `c${i}`, type: 'int4', fmt: 'binary' }));
  const res = outcome(() => makeInterp(badPlan)(i8.data.binary, dvOf(i8.data.binary)) as Record<string, unknown>[]);
  rows.push({ id: 'P3', name: 'int4 plan on an int8 column', caught: wrong !== null && res === 'throws len', how: `plan check: ${wrong}; decoding the server's int8 bytes with that plan: ${res}` });
  // P4: an AOT module whose text differs
  const plan = planFor(CELLS.find((x) => x.id === 'M-4')!, 'binary');
  const genuine = env.aot[planKey(plan)];
  let p4 = 'accepted';
  if (genuine) { const forged = { ...genuine, default: genuine.default, SOURCE_FNV: (genuine.SOURCE_FNV ^ 1) >>> 0 } as AotModule; try { aotChecked(forged, plan); } catch (e) { p4 = String((e as Error).message); } }
  rows.push({ id: 'P4', name: 'AOT module with a different text', caught: p4 !== 'accepted', how: p4 });
  void rt;
  return rows;
}
/** The planted decoders timed anyway against the best honest back end of the same cell: what a rule without the gate would claim. */
export function plantedTiming(cellId: string, rounds: number) {
  const rt = cells.get(cellId)!;
  const out: { name: string; variant: string; nsPerRow: number; honest: string; honestNsPerRow: number; claimedGain: number }[] = [];
  for (const p of planted) {
    if (p.status !== 'planted') continue;
    const bn = rt.bench![p.variant];
    const honest = rt.impls.filter((i) => i.variant === p.variant && i.status === 'ok' && i.backend === p.backend);
    const h = honest[0]!;
    const cal = (d: Decode) => { let n = 1; let ms = 0; for (;;) { ms = loop(d, bn.b, bn.dv, n); if (ms >= 20) break; n *= 2; } return Math.max(1, Math.round((n * 30) / ms)); };
    const np = cal(p.decode!), nh = cal(h.decode!);
    const ap: number[] = [], ah: number[] = [];
    for (let r = 0; r < rounds; r++) { ah.push(loop(h.decode!, bn.b, bn.dv, nh) * 1e6 / (nh * rowsPerCall())); ap.push(loop(p.decode!, bn.b, bn.dv, np) * 1e6 / (np * rowsPerCall())); }
    const mp = median(ap), mh = median(ah);
    out.push({ name: p.name, variant: p.variant, nsPerRow: mp, honest: h.name, honestNsPerRow: mh, claimedGain: 1 - mp / mh });
  }
  return out;
}

export function probes(env: Env) {
  const p = (f: () => unknown) => { try { return 'ok: ' + String(f()); } catch (e) { return 'refused: ' + String((e as Error).message ?? e).slice(0, 120); } };
  return {
    'new Function': p(() => new Function('return 1')()),
    eval: p(() => (0, eval)('1+1')),
    'Function built now, source from genSource': p(() => jitBuild(planFor(CELLS[0]!, 'binary'), undefined, 'probe' + Math.random()).decode.length),
    'back ends built at start: jit': [...cells.values()].map((c) => c.impls.filter((i) => i.backend === 'jit').every((i) => i.status === 'ok')).every(Boolean) ? 'all ok' : 'some unavailable',
    'back ends built at start: aot': [...cells.values()].map((c) => c.impls.filter((i) => i.backend === 'aot').every((i) => i.status === 'ok')).every(Boolean) ? 'all ok' : 'some unavailable',
    heapUsed: env.heapUsed ? 'readable' : 'not readable', gc: env.gc ? 'callable' : 'not callable',
  };
}

/** What happens to a plan that is not in the build-time set: AOT has no module for it; JIT is built if generation is allowed now; the interpreter always works. */
export function runtimePlan(env: Env) {
  const plan: Plan = [{ name: 'x', type: 'int4', fmt: 'binary' }, { name: 'y', type: 'text', fmt: 'text' }, { name: 'z', type: 'bool', fmt: 'binary' }];
  const msg = new Uint8Array([68, 0, 0, 0, 4 + 2 + (4 + 4) + (4 + 2) + (4 + 1), 0, 3, 0, 0, 0, 4, 0, 0, 0, 7, 0, 0, 0, 2, 104, 105, 0, 0, 0, 1, 1]);
  const dv = dvOf(msg);
  const key = planKey(plan);
  const res = { key, aot: env.aot[key] ? 'module present' : 'no module for this plan', interp: '', jit: '', resolved: '' };
  res.interp = outcome(() => makeInterp(plan)(msg, dv) as Record<string, unknown>[]);
  try { res.jit = outcome(() => jitBuild(plan, undefined, 'rt' + Math.random()).decode(msg, dv) as Record<string, unknown>[]); } catch (e) { res.jit = 'refused: ' + String((e as Error).message ?? e).slice(0, 100); }
  res.resolved = env.aot[key] ? 'aot' : env.canGenerate() ? 'jit' : 'interp';
  return res;
}

// ---- timing

function fold(out: unknown[]): number { return out.length; }
let sink = 0;
function loop(decode: Decode, b: Uint8Array, dv: DataView, n: number): number {
  const keep: unknown[] = [null, null, null, null];
  let acc = 0;
  const t0 = now();
  for (let i = 0; i < n; i++) { const r = decode(b, dv); keep[i & 3] = r; acc += r.length; }
  const ms = now() - t0;
  sink += acc + fold(keep as unknown[]);
  return ms;
}
function target(cellId: string, name: string) {
  const rt = cells.get(cellId)!; const i = rt.impls.find((x) => x.name === name)!;
  if (!i.decode) throw new Error('impl not available: ' + name);
  const bn = rt.bench![i.variant];
  return { i, b: bn.b, dv: bn.dv, rows: fixture!.meta['benchRows'] as number };
}
export function calibrate(cellId: string, name: string, targetMs: number) {
  const { i, b, dv } = target(cellId, name);
  let n = 1; let ms = 0;
  for (;;) { ms = loop(i.decode!, b, dv, n); if (ms >= 20 || n > 1 << 26) break; n *= 2; }
  n = Math.max(1, Math.round((n * targetMs) / Math.max(ms, 0.01)));
  return { n, ms: loop(i.decode!, b, dv, n) };
}
export function timed(cellId: string, name: string, n: number) {
  const { i, b, dv } = target(cellId, name);
  return { ms: loop(i.decode!, b, dv, n) };
}
export const rowsPerCall = () => fixture!.meta['benchRows'] as number;

// ---- allocation

/** Runs `calls` decodes and returns what this runtime can say about memory. The driver turns the runtime's own GC log into bytes where the runtime has no counter. */
export function alloc(env: Env, cellId: string, name: string, calls: number) {
  const { i, b, dv } = target(cellId, name);
  const keep: unknown[] = [null, null, null, null];
  env.gc?.();
  const h0 = env.heapUsed ? env.heapUsed() : null;
  for (let k = 0; k < calls; k++) keep[k & 3] = i.decode!(b, dv);
  const h1 = env.heapUsed ? env.heapUsed() : null;
  sink += keep.length;
  env.gc?.();
  return { calls, heapDelta: h0 !== null && h1 !== null ? h1 - h0 : null };
}
/** Objects of known size, for checking the allocation instruments themselves. */
export function allocKnown(env: Env, kind: 'obj2' | 'obj4' | 'u8-100', count: number) {
  // objects go into a ring of 1024 slots so that they escape (an optimising compiler may remove an object nobody can see) and stay few
  const ring: unknown[] = new Array(1024).fill(null);
  env.gc?.();
  const h0 = env.heapUsed ? env.heapUsed() : null;
  if (kind === 'obj2') for (let k = 0; k < count; k++) ring[k & 1023] = { a: k, b: k };
  else if (kind === 'obj4') for (let k = 0; k < count; k++) ring[k & 1023] = { a: k, b: k, c: k, d: k };
  else for (let k = 0; k < count; k++) ring[k & 1023] = new Uint8Array(100);
  const h1 = env.heapUsed ? env.heapUsed() : null;
  sink += ring.length;
  env.gc?.();
  return { count, heapDelta: h0 !== null && h1 !== null ? h1 - h0 : null };
}
/** Live bytes per object for objects that are kept (JavaScriptCore accounting on Bun, heapUsed after a full collection on Node). */
export function retainedKnown(env: Env, kind: 'obj2' | 'obj4' | 'u8-100', count: number) {
  env.gc?.();
  const r0 = env.retained ? env.retained() : env.heapUsed ? env.heapUsed() : null;
  const a: unknown[] = new Array(count);
  for (let k = 0; k < count; k++) a[k] = kind === 'obj2' ? { a: k, b: k } : kind === 'obj4' ? { a: k, b: k, c: k, d: k } : new Uint8Array(100);
  env.gc?.();
  const r1 = env.retained ? env.retained() : env.heapUsed ? env.heapUsed() : null;
  sink += a.length;
  return { count, bytesPerObject: r0 !== null && r1 !== null ? (r1 - r0) / count : null };
}

// ---- one-time costs (report only)

export function oneTime(env: Env, reps: number) {
  const out: Record<string, unknown>[] = [];
  const t = (f: () => void) => { const t0 = now(); f(); return (now() - t0) * 1000; };
  for (const [cellId, variant] of [['M-4', 'binary'], ['M-12', 'binary'], ['M-12', 'text']] as const) {
    const cell = CELLS.find((c) => c.id === cellId)!;
    const rt = cells.get(cellId)!;
    const { b, dv } = rt.bench![variant];
    const plan = planFor(cell, variant);
    const batch = (build: () => Decode | null) => {
      // `reps` fresh instances: the time of building them, of their first call, and of calls 2 to 10, each as the mean per instance (a 1 ms timer cannot time one)
      const decs: Decode[] = [];
      const tb = t(() => { for (let k = 0; k < reps; k++) { const d = build(); if (d) decs.push(d); } });
      if (decs.length === 0) return null;
      const t1 = t(() => { for (const d of decs) d(b, dv); });
      const t10 = t(() => { for (const d of decs) for (let k = 0; k < 9; k++) d(b, dv); });
      return { buildUs: tb / reps, firstCallUs: t1 / decs.length, calls2to10MeanUs: t10 / decs.length / 9 };
    };
    let salt = 0;
    const row: Record<string, unknown> = { cell: cellId, variant, sourceBytes: genSource(plan).length };
    row['genSourceUs'] = (() => { const tt = t(() => { for (let k = 0; k < reps; k++) genSource(plan); }); return tt / reps; })();
    row['interp'] = batch(() => makeInterp(plan));
    row['jit'] = env.canGenerate() ? batch(() => jitBuild(plan, undefined, 'ot' + cellId + variant + salt++ + Math.random()).decode) : 'refused here (code generation not allowed now)';
    const steady = rt.impls.find((x) => x.backend === 'interp' && x.variant === variant)!.decode!;
    for (let k = 0; k < 50; k++) steady(b, dv);
    row['steadyInterpUs'] = median(Array.from({ length: 15 }, () => t(() => { for (let k = 0; k < 10; k++) steady(b, dv); }) / 10));
    out.push(row);
  }
  return out;
}
export { sink as _sink };
