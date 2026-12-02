export interface Env {
  runtime: string;
  hasFunction: boolean;
  hasBuffer: boolean;
  wasm: WebAssembly.Module | null;
  wasmPlanted: WebAssembly.Module | null;
  wasmBytes: Uint8Array | null;
}
export type Kind = 'ref' | 'js' | 'accel' | 'report' | 'planted';
export interface Impl<I, O> {
  name: string;
  kind: Kind;
  note?: string;
  /** Returns the function, or a string saying why it is unavailable on this runtime. */
  make(env: Env): ((input: I) => O) | string;
  /** Replaces deepEq when the candidate's output type differs on purpose (a number for a bigint). */
  equalTo?: (ref: unknown, out: unknown) => boolean;
}
export interface Case<I> { name: string; input: I }
export interface CellDef<I> { id: string; input: I; ops: number; opsUnit: string; desc: string }
/** One reference and the implementations compared against it. A workload in rules.json is one or more groups. */
export interface Group<I, O> {
  workload: string;
  id: string;
  impls: Impl<I, O>[];
  cases(): Case<I>[];
  cells(): CellDef<I>[];
  sink(o: unknown): number;
  /** An independent expectation for an input (not another decoder), or undefined. */
  oracle?(input: I): O | undefined;
}
export function utf8(s: string): Uint8Array { return new TextEncoder().encode(s); }
/** A small number that depends on the end of an output, so that the work cannot be dropped. */
export function lastOf(o: unknown): number {
  if (typeof o === 'number') return o | 0;
  if (typeof o === 'bigint') return Number(BigInt.asIntN(32, o));
  if (Array.isArray(o)) { const l = o[o.length - 1]; return o.length + (typeof l === 'number' ? l | 0 : typeof l === 'bigint' ? Number(BigInt.asIntN(32, l)) : typeof l === 'string' ? l.length : l && (l as { length?: number }).length !== undefined ? (l as { length: number }).length : 0); }
  return ((o as { length?: number }).length ?? 0) | 0;
}
