// The three back ends for one plan: interpreter (one generic loop over the plan), source generation (JIT: built with Function; AOT: the same source emitted at build time and loaded as a module).
import { CODECS, HELPERS, PLANTED_CODECS, PLANTED_HELPERS, codecKey, fail } from './codecs.ts';
import type { Plan } from './plan.ts';

export type Decode = (b: Uint8Array, dv: DataView) => Record<string, unknown>[];
export interface Planted { /** omit this column from every row object (the rest is decoded) */ drop?: number; /** int8 binary read through a 32-bit read */ width?: boolean }

export function makeInterp(plan: Plan, planted?: Planted): Decode {
  const ncols = plan.length;
  const names = plan.map((c) => c.name);
  const fns = plan.map((c) => { const k = codecKey(c.type, c.fmt); return (planted?.width && PLANTED_CODECS[k] ? PLANTED_CODECS[k] : CODECS[k]!).fn; });
  const drop = planted?.drop ?? -1;
  return function decode(b, dv) {
    const out: Record<string, unknown>[] = [];
    const end = b.length;
    let p = 0;
    while (p < end) {
      if (end - p < 7) fail('trunc');
      if (b[p] !== 68) fail('tag');
      const mend = p + 1 + dv.getInt32(p + 1);
      if (mend > end || mend < p + 7) fail('trunc');
      if (dv.getInt16(p + 5) !== ncols) fail('ncols');
      let q = p + 7;
      const row: Record<string, unknown> = {};
      for (let i = 0; i < ncols; i++) {
        if (q + 4 > mend) fail('len');
        const n = dv.getInt32(q); q += 4;
        let v: unknown = null;
        if (n >= 0) { if (n > mend - q) fail('len'); v = fns[i]!(b, dv, q, n); q += n; }
        if (i !== drop) row[names[i]!] = v;
      }
      if (q !== mend) fail('len');
      out.push(row);
      p = mend;
    }
    return out;
  };
}

/** Source of `function make(h) { return function decode(b, dv) {...} }` for a plan. The same text is built with Function (JIT) or written to a module (AOT). */
export function genSource(plan: Plan, planted?: Planted): string {
  const lines: string[] = [];
  const cols = plan.map((c, i) => ({ c, i, k: codecKey(c.type, c.fmt) }));
  const codec = (k: string) => (planted?.width && PLANTED_CODECS[k] ? PLANTED_CODECS[k]! : CODECS[k]!);
  lines.push('function make(h) {', '  const fail = h.fail;');
  const helperKeys = [...new Set(cols.filter((x) => !codec(x.k).inline).map((x) => x.k))];
  helperKeys.forEach((k, j) => lines.push(`  const f${j} = h[${JSON.stringify(k)}];`));
  lines.push('  return function decode(b, dv) {', '    const out = [];', '    const end = b.length;', '    let p = 0;', '    while (p < end) {',
    "      if (end - p < 7) fail('trunc');", "      if (b[p] !== 68) fail('tag');", '      const mend = p + 1 + dv.getInt32(p + 1);',
    "      if (mend > end || mend < p + 7) fail('trunc');", `      if (dv.getInt16(p + 5) !== ${plan.length}) fail('ncols');`, '      let q = p + 7;',
    `      let ${cols.map((x) => 'v' + x.i).join(', ')};`);
  for (const { i, k } of cols) {
    const cd = codec(k);
    const body = cd.inline ? `let v; ${cd.inline} v${i} = v;` : `v${i} = f${helperKeys.indexOf(k)}(b, dv, q, n);`;
    lines.push(`      { if (q + 4 > mend) fail('len'); const n = dv.getInt32(q); q += 4; if (n < 0) v${i} = null; else { if (n > mend - q) fail('len'); ${body} q += n; } }`);
  }
  const lit = cols.filter((x) => x.i !== (planted?.drop ?? -1)).map((x) => `${JSON.stringify(x.c.name)}: v${x.i}`).join(', ');
  lines.push("      if (q !== mend) fail('len');", `      out.push({ ${lit} });`, '      p = mend;', '    }', '    return out;', '  };', '}');
  return lines.join('\n');
}

/** JIT: build with Function. Needs code generation to be allowed at the time of the call. */
export function jitBuild(plan: Plan, planted?: Planted, salt = ''): { decode: Decode; source: string } {
  const source = genSource(plan, planted);
  const make = new Function(`return (${source})${salt ? `\n//${salt}` : ''}`)() as (h: unknown) => Decode;
  return { decode: make(planted ? PLANTED_HELPERS : HELPERS), source };
}
export type AotModule = { default: (h: unknown) => Decode; SOURCE_FNV: number; SOURCE_LEN: number };
/** 32-bit FNV-1a of a source text: lets a runtime check that an AOT module holds the text genSource produces now, without a crypto API. */
export function fnv(s: string): number { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; }
export function aotBuild(m: AotModule): Decode { return m.default(HELPERS); }
