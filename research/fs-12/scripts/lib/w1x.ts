// W1X: where the time goes inside the accelerated W1 path. Report only; not part of the rule. The reference is the full wasm-lit path;
// every other candidate is one stage of it, equal to it only in row count (or, for the read-back, in full).
import type { CellDef, Group, Impl } from './types.ts';
import type { W1In } from './w1.ts';
import { genRows, readLit, w1 } from './w1.ts';
import { Decoder } from './kernel.ts';

type Row = Record<string, unknown>;
function stage(name: string, note: string, kind: Impl<W1In, unknown>['kind'], mk: (d: Decoder) => (i: W1In) => unknown, equal?: (ref: unknown, out: unknown) => boolean): Impl<W1In, unknown> {
  return { name, kind, note, equalTo: equal, make: (env) => { if (!env.wasm) return 'no WebAssembly module on this runtime'; return mk(new Decoder(env.wasm)); } };
}
const rowsEqual = (ref: unknown, out: unknown) => Array.isArray(ref) && out === ref.length;
const impls: Impl<W1In, unknown>[] = [
  stage('full', 'copy-in, kernel call, literal read-back: the wasm-lit path', 'ref', (d) => (i) => readLit(d, d.decode(i.buf, i.ncols, i.types, true), i)),
  stage('copy-in+call', 'copy-in and the kernel call, no read-back', 'report', (d) => (i) => d.decode(i.buf, i.ncols, i.types, true), rowsEqual),
  stage('call-only', 'the kernel call alone, input already resident, no read-back', 'report', (d) => (i) => d.decode(i.buf, i.ncols, i.types, false), rowsEqual),
  stage('copy-in-only', 'memory.set of the input and nothing else', 'report', (d) => { let ready = false; return (i) => { if (!ready || d.cap === 0) { d.decode(i.buf, i.ncols, i.types, true); ready = true; } d.u8.set(i.buf, d.inPtr); return 0; }; }, () => true),
  stage('read-back-only', 'build the row objects from columns already decoded in linear memory', 'report', (d) => { let rows = -1; let seen: W1In | null = null; return (i) => { if (seen !== i) { rows = d.decode(i.buf, i.ncols, i.types, true); seen = i; } return readLit(d, rows, i); }; }, (ref, out) => JSON.stringify(ref, (_k, v) => (typeof v === 'bigint' ? v + 'n' : v)) === JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? v + 'n' : v))),
  { name: 'js-lit', kind: 'report', note: 'the hand-written JS decoder, for the same input', make: (env) => w1.impls.find((x) => x.name === 'js-lit')!.make(env) as (i: W1In) => unknown },
];
const cell = (n: number, m: number): CellDef<W1In> => ({ id: `W1X-n${n}-m${m}`, input: genRows(n, m, n * 31 + m), ops: n, opsUnit: 'row', desc: `breakdown of ${n} rows x ${m} columns (same bytes as W1-n${n}-m${m})` });
export const w1x: Group<W1In, unknown> = {
  workload: 'W1X',
  id: 'W1X',
  impls,
  cases: () => w1.cases().filter((c) => !c.name.startsWith('err-')),
  cells: () => [cell(10, 4), cell(1000, 4), cell(1000, 8), cell(20000, 8)],
  sink: (o) => (Array.isArray(o) ? (o as Row[]).length + (typeof (o[o.length - 1] as Row | undefined)?.['id'] === 'number' ? ((o[o.length - 1] as Row)['id'] as number) : 0) : (o as number) | 0),
};
