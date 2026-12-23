// The cells, candidates, gate and timed loop, shared by the Node/Bun server and the workerd worker (FS-09's shape).
import fixture from '../../work/fixture.json' with { type: 'json' };
import { decodeAll, interp, jit, planColumn, type Col, type ColDef, type Fmt, type Model, type Row, type RowDecoder } from '../lib/codec.ts';
import { canonValue } from '../lib/canon.ts';
import type { RefKind } from '../lib/corpus.ts';

interface Captured { columns: ColDef[]; text: string; binary: string; reference: string[][] }
const fx = fixture as unknown as { utf8Ids: number[]; rows: number; cells: Record<string, Captured> };
const ids = new Set(fx.utf8Ids);

const temporal: Record<string, RefKind> = { date: 'date', datetime0: 'datetime', datetime6: 'datetime', timestamp6: 'timestamp', time6: 'time' };
const refKinds: Record<string, RefKind[]> = {};
function refsFor(id: string, cols: Col[]): RefKind[] {
  return (refKinds[id] ??= cols.map((c): RefKind => (c.kind === 'f32' || c.kind === 'f64' ? 'float' : c.kind === 'year' ? 'year' : c.kind === 'str' ? 'str' : c.kind === 'date' ? 'date' : c.kind === 'time' ? 'time' : c.kind === 'datetime' ? (temporal[id] ?? 'datetime') : 'text')));
}

/** A temporal value of the string model, read back into parts by the harness (not by a decoder under test). */
function fromString(ref: RefKind, v: string): unknown {
  if (ref === 'time') {
    const m = /^(-?)(\d+):(\d\d):(\d\d)(?:\.(\d+))?$/.exec(v)!;
    return { neg: m[1] === '-', h: Number(m[2]), mi: Number(m[3]), s: Number(m[4]), us: Number((m[5] ?? '').padEnd(6, '0')) };
  }
  const m = /^(\d{4})-(\d\d)-(\d\d)(?: (\d\d):(\d\d):(\d\d)(?:\.(\d+))?)?$/.exec(v)!;
  return { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]), h: Number(m[4] ?? 0), mi: Number(m[5] ?? 0), s: Number(m[6] ?? 0), us: Number((m[7] ?? '').padEnd(6, '0')) };
}

export const IMPLS = ['interp-text', 'interp-binary', 'jit-text', 'jit-binary'] as const;
interface Impl { row: RowDecoder; u: Uint8Array; dv: DataView }
interface Cell { id: string; impls: Map<string, Impl>; cols: Record<Fmt, Col[]> }
const cells = new Map<string, Cell>();

const bytes = (b64: string) => { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };

export function build(): void {
  for (const [name, c] of Object.entries(fx.cells)) {
    for (const model of (temporal[name] ? ['string', 'parts'] : ['string']) as Model[]) {
      const id = temporal[name] ? `${name}:${model}` : name;
      const cols = c.columns.map((d) => planColumn(d, ids, true, { bigintAsNumber: name === 'bigint_num' }));
      const impls = new Map<string, Impl>();
      const buf: Record<Fmt, Uint8Array> = { text: bytes(c.text), binary: bytes(c.binary) };
      for (const impl of IMPLS) {
        const [backend, fmt] = impl.split('-') as ['interp' | 'jit', Fmt];
        const u = buf[fmt];
        impls.set(impl, { row: (backend === 'jit' ? jit : interp)(cols, fmt, model), u, dv: new DataView(u.buffer) });
      }
      cells.set(id, { id, impls, cols: { text: cols, binary: cols } });
    }
  }
}

export const cellList = () => [...cells.keys()];

/** Every candidate against the server's values; a candidate that is not equal is not allowed to stand. */
export function gate(id: string): { name: string; checked: number; wrong: number; example?: string }[] {
  const cell = cells.get(id)!;
  const [name, model] = id.split(':') as [string, Model | undefined];
  const ref = fx.cells[name]!.reference;
  return IMPLS.map((impl) => {
    const x = cell.impls.get(impl)!;
    const cols = cell.cols.text;
    const kinds = refsFor(name, cols);
    let checked = 0, wrong = 0, example: string | undefined;
    decodeAll(x.u, x.dv, x.row).forEach((row: Row, r) => cols.forEach((col, i) => {
      checked++;
      let v = row[col.name];
      if (typeof v === 'string' && model !== 'parts' && (kinds[i] === 'date' || kinds[i] === 'datetime' || kinds[i] === 'timestamp' || kinds[i] === 'time')) v = fromString(kinds[i]!, v);
      const got = canonValue(col, kinds[i]!, v);
      if (got !== ref[r]![i]) { wrong++; example ??= `row ${r} ${col.name}: ${got.slice(0, 40)} want ${ref[r]![i]!.slice(0, 40)}`; }
    }));
    return { name: impl, checked, wrong, example };
  });
}

// one loop for all candidates, so the call site is polymorphic; results are kept and folded so nothing is dropped
const keep: Row[][] = [];
let sink = 0;
function loop(x: Impl, n: number): void {
  for (let i = 0; i < n; i++) {
    const out = decodeAll(x.u, x.dv, x.row);
    keep[i & 3] = out;
    sink += out.length;
  }
}
export function timed(id: string, impl: string, n: number): { ms: number; sink: number } {
  const x = cells.get(id)!.impls.get(impl)!;
  const t0 = performance.now();
  loop(x, n);
  return { ms: performance.now() - t0, sink };
}
export function calibrate(id: string, impl: string, targetMs: number): { n: number } {
  let n = 1, ms = 0;
  for (;;) {
    ms = timed(id, impl, n).ms;
    if (ms >= 20) break;
    n *= 2;
  }
  return { n: Math.max(1, Math.round((n * targetMs) / ms)) };
}

export function handle(path: string, a: { cell: string; impl: string; n: number; targetMs: number }, info: Record<string, unknown>): unknown {
  switch (path) {
    case '/info': return { ...info, cells: cellList(), rows: fx.rows };
    case '/gate': return gate(a.cell);
    case '/calibrate': return calibrate(a.cell, a.impl, a.targetMs);
    case '/run': return timed(a.cell, a.impl, a.n);
    default: return undefined;
  }
}
