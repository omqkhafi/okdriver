// W4: one object per row from values that are already decoded. Columns arrive as arrays; the output is an array of rows.
import type { Case, CellDef, Group, Impl } from './types.ts';
import { rng, randInt } from './rng.ts';
import { deepEq } from './eq.ts';

export interface W4In { n: number; m: number; keys: string[]; cols: unknown[][] }
type Row = Record<string, unknown>;
const KEYS = ['id', 'big', 'name', 'ts', 'id2', 'big2', 'name2', 'ts2'];

function gen(n: number, m: number, seed: number): W4In {
  const r = rng(seed);
  const cols: unknown[][] = [];
  for (let c = 0; c < m; c++) {
    const col: unknown[] = [];
    for (let i = 0; i < n; i++) {
      if (r() < 0.03) { col.push(null); continue; }
      const t = c % 4;
      col.push(t === 0 ? randInt(r, -2147483648, 2147483647) : t === 1 ? BigInt(randInt(r, -(2 ** 40), 2 ** 40)) * 1000n + 7n : t === 2 ? 'name-' + randInt(r, 0, 99999) : new Date(randInt(r, 0, 4102444800) * 1000));
    }
    cols.push(col);
  }
  return { n, m, keys: KEYS.slice(0, m), cols };
}
class Row4 { id: unknown; big: unknown; name: unknown; ts: unknown; constructor(a: unknown, b: unknown, c: unknown, d: unknown) { this.id = a; this.big = b; this.name = c; this.ts = d; } }
class Row8 {
  id: unknown; big: unknown; name: unknown; ts: unknown; id2: unknown; big2: unknown; name2: unknown; ts2: unknown;
  constructor(a: unknown, b: unknown, c: unknown, d: unknown, e: unknown, f: unknown, g: unknown, h: unknown) { this.id = a; this.big = b; this.name = c; this.ts = d; this.id2 = e; this.big2 = f; this.name2 = g; this.ts2 = h; }
}
function literal(i: W4In): Row[] {
  const { n, cols } = i;
  const out: Row[] = new Array(n);
  const [a, b, c, d, e, f, g, h] = cols;
  if (i.m === 4) for (let r = 0; r < n; r++) out[r] = { id: a![r], big: b![r], name: c![r], ts: d![r] };
  else for (let r = 0; r < n; r++) out[r] = { id: a![r], big: b![r], name: c![r], ts: d![r], id2: e![r], big2: f![r], name2: g![r], ts2: h![r] };
  return out;
}
function cls(i: W4In): Row[] {
  const { n, cols } = i;
  const out: Row[] = new Array(n);
  const [a, b, c, d, e, f, g, h] = cols;
  if (i.m === 4) for (let r = 0; r < n; r++) out[r] = new Row4(a![r], b![r], c![r], d![r]) as unknown as Row;
  else for (let r = 0; r < n; r++) out[r] = new Row8(a![r], b![r], c![r], d![r], e![r], f![r], g![r], h![r]) as unknown as Row;
  return out;
}
function fromEntries(i: W4In): Row[] {
  const { n, m, keys, cols } = i;
  const out: Row[] = new Array(n);
  for (let r = 0; r < n; r++) {
    const ent: [string, unknown][] = new Array(m);
    for (let c = 0; c < m; c++) ent[c] = [keys[c]!, cols[c]![r]];
    out[r] = Object.fromEntries(ent);
  }
  return out;
}
function assignLoop(i: W4In): Row[] {
  const { n, m, keys, cols } = i;
  const out: Row[] = new Array(n);
  for (let r = 0; r < n; r++) { const o: Row = {}; for (let c = 0; c < m; c++) o[keys[c]!] = cols[c]![r]; out[r] = o; }
  return out;
}
const gens = new Map<string, (cols: unknown[][], n: number) => Row[]>();
function generated(i: W4In): Row[] {
  const key = i.keys.join(',');
  let f = gens.get(key);
  if (!f) {
    const body = `const out=new Array(n);${i.keys.map((_, c) => `const c${c}=cols[${c}];`).join('')}for(let r=0;r<n;r++)out[r]={${i.keys.map((k, c) => `${JSON.stringify(k)}:c${c}[r]`).join(',')}};return out;`;
    f = new Function('cols', 'n', body) as (cols: unknown[][], n: number) => Row[];
    gens.set(key, f);
  }
  return f(i.cols, i.n);
}
const impls: Impl<W4In, Row[]>[] = [
  { name: 'literal', kind: 'ref', note: 'object literal written out per shape', make: () => literal },
  { name: 'class', kind: 'report', note: 'class instances: not a plain object (ADR 017), compared on own properties only', make: () => cls },
  { name: 'fromEntries', kind: 'js', note: 'Object.fromEntries of [key, value] pairs', make: () => fromEntries },
  { name: 'assign-loop', kind: 'js', note: 'o[key] = value in a loop', make: () => assignLoop },
  { name: 'generated', kind: 'js', note: 'object-literal loop generated per shape with Function', make: (env) => (env.hasFunction ? generated : 'Function is refused on this runtime') },
];
impls[1]!.equalTo = (ref, out) => deepEq(ref, out, false);
export const w4: Group<W4In, Row[]> = {
  workload: 'W4',
  id: 'W4',
  impls,
  cases: (): Case<W4In>[] => [{ name: 'm4-n0', input: gen(0, 4, 1) }, { name: 'm4-n1', input: gen(1, 4, 2) }, { name: 'm4-n300', input: gen(300, 4, 3) }, { name: 'm8-n300', input: gen(300, 8, 4) }, { name: 'm8-n1', input: gen(1, 8, 5) }],
  cells: (): CellDef<W4In>[] => [
    { id: 'W4-m4', input: gen(1000, 4, 41), ops: 1000, opsUnit: 'object', desc: '1000 objects of 4 fields (number, bigint, string, Date; 3 percent null)' },
    { id: 'W4-m8', input: gen(1000, 8, 42), ops: 1000, opsUnit: 'object', desc: '1000 objects of 8 fields' },
  ],
  sink(o) { const a = o as Row[]; const l = a[a.length - 1]; return a.length + (l && typeof l.id === 'number' ? l.id : 0); },
};
