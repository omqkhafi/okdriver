// W1: a buffer of N text-format DataRow messages of M columns into plain objects. Column types repeat [int4, int8, text, timestamp].
import type { Case, CellDef, Env, Group, Impl } from './types.ts';
import { utf8 } from './types.ts';
import { rng, randInt } from './rng.ts';
import { Decoder, text } from './kernel.ts';
import { td, strFrom } from './text.ts';
import { deepEq } from './eq.ts';

/** `expected` is set where the inputs were generated from known values, so the reference can be checked against something that is not a decoder. */
export interface W1In { buf: Uint8Array; ncols: number; types: Uint8Array; keys: string[]; expected?: Record<string, unknown>[] }
type Row = Record<string, unknown>;
const E_TAG = 1, E_LEN = 2, E_NCOLS = 3, E_DIGIT = 4, E_RANGE = 5, E_TRUNC = 6, E_TS = 7;
const err = (code: number, r: number, c: number) => new Error(`E${code}:${r}:${c}`);

export function schema(m: number): { types: Uint8Array; keys: string[] } {
  const base = ['id', 'big', 'name', 'ts'];
  const types = new Uint8Array(m);
  const keys: string[] = [];
  for (let c = 0; c < m; c++) { types[c] = c % 4; keys.push(base[c % 4]! + (c >= 4 ? String(Math.floor(c / 4) + 1) : '')); }
  return { types, keys };
}

// ---------------------------------------------------------------- input builders
export function rowBytes(cells: (Uint8Array | null)[]): Uint8Array {
  let n = 4 + 2;
  for (const c of cells) n += 4 + (c ? c.length : 0);
  const out = new Uint8Array(1 + n);
  const dv = new DataView(out.buffer);
  out[0] = 68; dv.setInt32(1, n); dv.setInt16(5, cells.length);
  let p = 7;
  for (const c of cells) {
    if (c === null) { dv.setInt32(p, -1); p += 4; } else { dv.setInt32(p, c.length); p += 4; out.set(c, p); p += c.length; }
  }
  return out;
}
export function concat(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const S = (s: string) => utf8(s);
const pad2 = (n: number) => (n < 10 ? '0' : '') + n;

export function genRows(n: number, m: number, seed: number): W1In {
  const r = rng(seed);
  const { types, keys } = schema(m);
  const words = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-';
  const odd = ['é', 'ü', '日本', '😀', 'ß', 'Ω'];
  const rows: Uint8Array[] = [];
  const expected: Row[] = [];
  for (let i = 0; i < n; i++) {
    const cells: (Uint8Array | null)[] = [];
    const eo: Row = {};
    for (let c = 0; c < m; c++) {
      if (c > 0 && r() < 0.03) { cells.push(null); eo[keys[c]!] = null; continue; }
      const t = types[c]!;
      if (t === 0) {
        const mag = 10 ** randInt(r, 0, 9);
        let v = Math.floor(r() * mag);
        if (v > 2147483647) v = 2147483647;
        const sv = r() < 0.3 ? -v : v;
        cells.push(S(String(sv))); eo[keys[c]!] = sv === 0 ? 0 : sv;
      } else if (t === 1) {
        const k = r(); const nd = k < 0.5 ? randInt(r, 1, 9) : k < 0.8 ? randInt(r, 10, 15) : randInt(r, 16, 19);
        let s = String(randInt(r, nd === 19 ? 1 : 1, nd === 19 ? 8 : 9));
        for (let j = 1; j < nd; j++) s += String(randInt(r, 0, 9));
        const ss = r() < 0.2 ? '-' + s : s;
        cells.push(S(ss)); eo[keys[c]!] = BigInt(ss);
      } else if (t === 2) {
        const len = r() < 0.3 ? randInt(r, 12, 40) : randInt(r, 3, 12);
        let s = '';
        for (let j = 0; j < len; j++) s += words[Math.floor(r() * words.length)];
        if (r() < 0.05) s += odd[Math.floor(r() * odd.length)];
        cells.push(S(s)); eo[keys[c]!] = s;
      } else {
        const f = r();
        const frac = f < 0.6 ? '.' + String(randInt(r, 0, 999999)).padStart(6, '0') : f < 0.8 ? '.' + String(randInt(r, 0, 999)).padStart(3, '0') : '';
        const Y = randInt(r, 1970, 2099), Mo = randInt(r, 1, 12), D = randInt(r, 1, 28), h = randInt(r, 0, 23), mi = randInt(r, 0, 59), se = randInt(r, 0, 59);
        cells.push(S(`${Y}-${pad2(Mo)}-${pad2(D)} ${pad2(h)}:${pad2(mi)}:${pad2(se)}${frac}`));
        eo[keys[c]!] = new Date(Date.UTC(Y, Mo - 1, D, h, mi, se, frac ? Number((frac.slice(1) + '000').slice(0, 3)) : 0));
      }
    }
    rows.push(rowBytes(cells));
    expected.push(eo);
  }
  return { buf: concat(rows), ncols: m, types, keys, expected };
}

// ---------------------------------------------------------------- parsing helpers (the same rules as kernel/decode.c)
const I64MAX = 9223372036854775807n, I64MIN = -9223372036854775808n;
const rd32 = (b: Uint8Array, p: number) => (b[p]! << 24) | (b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!;

/** digits first (E_DIGIT), then range (E_RANGE). Returns the number of the leading '-' (0 or 1). */
function checkDigits(b: Uint8Array, s: number, e: number, r: number, c: number): number {
  const neg = e > s && b[s] === 45 ? 1 : 0;
  if (s + neg === e) throw err(E_DIGIT, r, c);
  for (let i = s + neg; i < e; i++) if (b[i]! - 48 > 9 || b[i]! < 48) throw err(E_DIGIT, r, c);
  return neg;
}
function i4(b: Uint8Array, s: number, e: number, r: number, c: number): number {
  const neg = checkDigits(b, s, e, r, c);
  let v = 0;
  for (let i = s + neg; i < e; i++) { v = v * 10 + (b[i]! - 48); if (v > 4294967296) throw err(E_RANGE, r, c); }
  if (neg ? v > 2147483648 : v > 2147483647) throw err(E_RANGE, r, c);
  return neg ? (-v | 0) : v;
}
/** optimised: strip leading zeros, up to 15 digits as a number, else two halves of at most 10 and 9 digits. */
function i8(b: Uint8Array, s: number, e: number, r: number, c: number): bigint {
  const neg = checkDigits(b, s, e, r, c);
  let i = s + neg;
  while (i < e - 1 && b[i] === 48) i++;
  const nd = e - i;
  if (nd <= 15) { let v = 0; for (; i < e; i++) v = v * 10 + (b[i]! - 48); return BigInt(neg ? -v : v); }
  if (nd > 19) throw err(E_RANGE, r, c);
  let hi = 0;
  const mid = e - 9;
  for (; i < mid; i++) hi = hi * 10 + (b[i]! - 48);
  let lo = 0;
  for (; i < e; i++) lo = lo * 10 + (b[i]! - 48);
  const v = BigInt(hi) * 1000000000n + BigInt(lo);
  if (neg ? v > 9223372036854775808n : v > I64MAX) throw err(E_RANGE, r, c);
  return neg ? -v : v;
}
function i8ref(b: Uint8Array, s: number, e: number, r: number, c: number): bigint {
  checkDigits(b, s, e, r, c);
  const v = BigInt(td.decode(b.subarray(s, e)));
  if (v > I64MAX || v < I64MIN) throw err(E_RANGE, r, c);
  return v;
}
const DIM = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function d2(b: Uint8Array, p: number): number {
  const x = b[p]! - 48, y = b[p + 1]! - 48;
  return x > 9 || x < 0 || y > 9 || y < 0 ? -1 : x * 10 + y;
}
function ts(b: Uint8Array, s: number, e: number, r: number, c: number): number {
  const n = e - s;
  if (n !== 19 && !(n >= 21 && n <= 26)) throw err(E_TS, r, c);
  if (b[s + 4] !== 45 || b[s + 7] !== 45 || b[s + 10] !== 32 || b[s + 13] !== 58 || b[s + 16] !== 58) throw err(E_TS, r, c);
  const a = d2(b, s), bb = d2(b, s + 2), mo = d2(b, s + 5), d = d2(b, s + 8), h = d2(b, s + 11), mi = d2(b, s + 14), se = d2(b, s + 17);
  if (a < 0 || bb < 0 || mo < 0 || d < 0 || h < 0 || mi < 0 || se < 0) throw err(E_TS, r, c);
  let ms = 0, k = 0;
  if (n > 19) {
    if (b[s + 19] !== 46) throw err(E_TS, r, c);
    for (let i = s + 20; i < e; i++) { const x = b[i]! - 48; if (x < 0 || x > 9) throw err(E_TS, r, c); if (k < 3) { ms = ms * 10 + x; k++; } }
    while (k < 3) { ms *= 10; k++; }
  }
  const y = a * 100 + bb;
  if (y < 1 || mo < 1 || mo > 12 || h > 23 || mi > 59 || se > 59 || d < 1) throw err(E_TS, r, c);
  let dim = DIM[mo - 1]!;
  if (mo === 2 && ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0)) dim = 29;
  if (d > dim) throw err(E_TS, r, c);
  // days from civil
  const yy = mo <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  const days = era * 146097 + doe - 719468;
  return days * 86400000 + h * 3600000 + mi * 60000 + se * 1000 + ms;
}

// ---------------------------------------------------------------- js-ref: the plain hand-written decoder
function jsRef(inp: W1In): Row[] {
  const { buf, ncols, types, keys } = inp;
  const out: Row[] = [];
  let p = 0, row = 0;
  while (p < buf.length) {
    if (buf.length - p < 5) throw err(E_TRUNC, row, 0);
    if (buf[p] !== 68) throw err(E_TAG, row, 0);
    const ml = rd32(buf, p + 1);
    if (ml < 6) throw err(E_LEN, row, 0);
    if (ml > buf.length - p - 1) throw err(E_TRUNC, row, 0);
    const end = p + 1 + ml;
    let q = p + 5;
    if (((buf[q]! << 8) | buf[q + 1]!) !== ncols) throw err(E_NCOLS, row, 0);
    q += 2;
    const o: Row = {};
    for (let c = 0; c < ncols; c++) {
      if (end - q < 4) throw err(E_LEN, row, c);
      const fl = rd32(buf, q); q += 4;
      if (fl === -1) { o[keys[c]!] = null; continue; }
      if (fl < 0 || fl > end - q) throw err(E_LEN, row, c);
      const t = types[c]!;
      if (t === 0) o[keys[c]!] = i4(buf, q, q + fl, row, c);
      else if (t === 1) o[keys[c]!] = i8ref(buf, q, q + fl, row, c);
      else if (t === 2) o[keys[c]!] = strFrom(buf, q, q + fl);
      else o[keys[c]!] = new Date(ts(buf, q, q + fl, row, c));
      q += fl;
    }
    if (q !== end) throw err(E_LEN, row, ncols);
    out.push(o);
    p = end; row++;
  }
  return out;
}

// ---------------------------------------------------------------- js-lit: written out for the two known shapes
let cur = 0;
function fld(buf: Uint8Array, q: number, end: number, r: number, c: number): number {
  if (end - q < 4) throw err(E_LEN, r, c);
  const fl = rd32(buf, q);
  cur = q + 4;
  if (fl !== -1 && (fl < 0 || fl > end - cur)) throw err(E_LEN, r, c);
  return fl;
}
function header(buf: Uint8Array, p: number, r: number, ncols: number): number {
  if (buf.length - p < 5) throw err(E_TRUNC, r, 0);
  if (buf[p] !== 68) throw err(E_TAG, r, 0);
  const ml = rd32(buf, p + 1);
  if (ml < 6) throw err(E_LEN, r, 0);
  if (ml > buf.length - p - 1) throw err(E_TRUNC, r, 0);
  if (((buf[p + 5]! << 8) | buf[p + 6]!) !== ncols) throw err(E_NCOLS, r, 0);
  return p + 1 + ml;
}
function jsLit(inp: W1In): Row[] {
  const { buf, ncols } = inp;
  if (ncols !== 4 && ncols !== 8) throw new Error('js-lit knows two shapes');
  const out: Row[] = [];
  let p = 0, r = 0;
  if (ncols === 4) {
    while (p < buf.length) {
      const end = header(buf, p, r, 4);
      let q = p + 7, fl: number;
      fl = fld(buf, q, end, r, 0); const a = fl === -1 ? null : i4(buf, cur, cur + fl, r, 0); q = fl === -1 ? cur : cur + fl;
      fl = fld(buf, q, end, r, 1); const b = fl === -1 ? null : i8(buf, cur, cur + fl, r, 1); q = fl === -1 ? cur : cur + fl;
      fl = fld(buf, q, end, r, 2); const c = fl === -1 ? null : strFrom(buf, cur, cur + fl); q = fl === -1 ? cur : cur + fl;
      fl = fld(buf, q, end, r, 3); const d = fl === -1 ? null : new Date(ts(buf, cur, cur + fl, r, 3)); q = fl === -1 ? cur : cur + fl;
      if (q !== end) throw err(E_LEN, r, 4);
      out.push({ id: a, big: b, name: c, ts: d });
      p = end; r++;
    }
  } else {
    while (p < buf.length) {
      const end = header(buf, p, r, 8);
      let q = p + 7, fl: number;
      fl = fld(buf, q, end, r, 0); const a = fl === -1 ? null : i4(buf, cur, cur + fl, r, 0); q = fl === -1 ? cur : cur + fl;
      fl = fld(buf, q, end, r, 1); const b = fl === -1 ? null : i8(buf, cur, cur + fl, r, 1); q = fl === -1 ? cur : cur + fl;
      fl = fld(buf, q, end, r, 2); const c = fl === -1 ? null : strFrom(buf, cur, cur + fl); q = fl === -1 ? cur : cur + fl;
      fl = fld(buf, q, end, r, 3); const d = fl === -1 ? null : new Date(ts(buf, cur, cur + fl, r, 3)); q = fl === -1 ? cur : cur + fl;
      fl = fld(buf, q, end, r, 4); const a2 = fl === -1 ? null : i4(buf, cur, cur + fl, r, 4); q = fl === -1 ? cur : cur + fl;
      fl = fld(buf, q, end, r, 5); const b2 = fl === -1 ? null : i8(buf, cur, cur + fl, r, 5); q = fl === -1 ? cur : cur + fl;
      fl = fld(buf, q, end, r, 6); const c2 = fl === -1 ? null : strFrom(buf, cur, cur + fl); q = fl === -1 ? cur : cur + fl;
      fl = fld(buf, q, end, r, 7); const d2_ = fl === -1 ? null : new Date(ts(buf, cur, cur + fl, r, 7)); q = fl === -1 ? cur : cur + fl;
      if (q !== end) throw err(E_LEN, r, 8);
      out.push({ id: a, big: b, name: c, ts: d, id2: a2, big2: b2, name2: c2, ts2: d2_ });
      p = end; r++;
    }
  }
  return out;
}

// ---------------------------------------------------------------- js-gen: source generated per schema (needs Function)
const H = { i4, i8, strFrom, ts, fld: (buf: Uint8Array, q: number, end: number, r: number, c: number) => fld(buf, q, end, r, c), header, cur: () => cur, E_LEN, err };
const genCache = new Map<string, (buf: Uint8Array) => Row[]>();
function jsGen(inp: W1In): Row[] {
  const key = inp.types.join(',') + '|' + inp.keys.join(',');
  let f = genCache.get(key);
  if (!f) {
    const m = inp.ncols;
    let src = `const {i4,i8,strFrom,ts,fld,header,cur,err}=H;\nreturn function(buf){const out=[];let p=0,r=0;while(p<buf.length){const end=header(buf,p,r,${m});let q=p+7,fl;\n`;
    const names: string[] = [];
    for (let c = 0; c < m; c++) {
      const t = inp.types[c]!;
      const conv = t === 0 ? `i4(buf,cur(),cur()+fl,r,${c})` : t === 1 ? `i8(buf,cur(),cur()+fl,r,${c})` : t === 2 ? `strFrom(buf,cur(),cur()+fl)` : `new Date(ts(buf,cur(),cur()+fl,r,${c}))`;
      src += `fl=fld(buf,q,end,r,${c});const v${c}=fl===-1?null:${conv};q=fl===-1?cur():cur()+fl;\n`;
      names.push(`${JSON.stringify(inp.keys[c])}:v${c}`);
    }
    src += `if(q!==end)throw err(${E_LEN},r,${m});out.push({${names.join(',')}});p=end;r++;}return out;}`;
    f = new Function('H', src)(H) as (buf: Uint8Array) => Row[];
    genCache.set(key, f);
  }
  return f(inp.buf);
}

// ---------------------------------------------------------------- accelerator readbacks
function readGeneric(d: Decoder, rows: number, inp: W1In): Row[] {
  const { buf, ncols, types, keys } = inp;
  const out: Row[] = new Array(rows);
  for (let r = 0; r < rows; r++) {
    const o: Row = {};
    for (let c = 0; c < ncols; c++) {
      const k = keys[c]!;
      if (d.nulls[c]![r]) { o[k] = null; continue; }
      const t = types[c]!;
      if (t === 0) o[k] = (d.data[c] as Int32Array)[r]!;
      else if (t === 1) o[k] = (d.data[c] as BigInt64Array)[r]!;
      else if (t === 2) o[k] = text(d, c, r, buf);
      else o[k] = new Date((d.data[c] as Float64Array)[r]!);
    }
    out[r] = o;
  }
  return out;
}
export function readLit(d: Decoder, rows: number, inp: W1In): Row[] {
  const { buf, ncols } = inp;
  const out: Row[] = new Array(rows);
  const n0 = d.nulls[0]!, n1 = d.nulls[1]!, n2 = d.nulls[2]!, n3 = d.nulls[3]!;
  const a = d.data[0] as Int32Array, b = d.data[1] as BigInt64Array, e = d.data[3] as Float64Array;
  if (ncols === 4) {
    for (let r = 0; r < rows; r++) out[r] = { id: n0[r] ? null : a[r]!, big: n1[r] ? null : b[r]!, name: n2[r] ? null : text(d, 2, r, buf), ts: n3[r] ? null : new Date(e[r]!) };
    return out;
  }
  const n4 = d.nulls[4]!, n5 = d.nulls[5]!, n6 = d.nulls[6]!, n7 = d.nulls[7]!;
  const a2 = d.data[4] as Int32Array, b2 = d.data[5] as BigInt64Array, e2 = d.data[7] as Float64Array;
  for (let r = 0; r < rows; r++) {
    out[r] = {
      id: n0[r] ? null : a[r]!, big: n1[r] ? null : b[r]!, name: n2[r] ? null : text(d, 2, r, buf), ts: n3[r] ? null : new Date(e[r]!),
      id2: n4[r] ? null : a2[r]!, big2: n5[r] ? null : b2[r]!, name2: n6[r] ? null : text(d, 6, r, buf), ts2: n7[r] ? null : new Date(e2[r]!),
    };
  }
  return out;
}
function accel(module: (env: Env) => WebAssembly.Module | null, lit: boolean, copy: boolean) {
  return (env: Env) => {
    const m = module(env);
    if (!m) return 'no WebAssembly module on this runtime';
    const d = new Decoder(m);
    return (inp: W1In) => {
      const rows = d.decode(inp.buf, inp.ncols, inp.types, copy);
      return lit && (inp.ncols === 4 || inp.ncols === 8) ? readLit(d, rows, inp) : readGeneric(d, rows, inp);
    };
  };
}

// ---------------------------------------------------------------- cases
function oneRow(cells: (string | null)[]): Uint8Array { return rowBytes(cells.map((c) => (c === null ? null : S(c)))); }
const ok4 = (a: string | null, b: string | null, c: string | null, d: string | null) => oneRow([a, b, c, d]);
function input4(buf: Uint8Array): W1In { return { buf, ncols: 4, ...schema(4) }; }
function mutate(b: Uint8Array, f: (x: Uint8Array) => void): Uint8Array { const x = b.slice(); f(x); return x; }

function allCases(): Case<W1In>[] {
  const cs: Case<W1In>[] = [];
  const add = (name: string, buf: Uint8Array, m = 4) => cs.push({ name, input: { buf, ncols: m, ...schema(m) } });
  add('empty-buffer', new Uint8Array(0));
  add('one-row', ok4('1', '2', 'x', '2020-01-01 00:00:00'));
  add('all-null', ok4(null, null, null, null));
  add('int4-extremes', concat([ok4('-2147483648', '0', '', '1970-01-01 00:00:00'), ok4('2147483647', '-0', 'é', '1970-01-01 00:00:00.5'), ok4('-0', '0007', '😀', '1970-01-01 00:00:00.999999'), ok4('0000000000000000000012', '-9223372036854775808', '日本語', '0001-01-01 00:00:00')]));
  add('int8-extremes', concat([ok4('1', '9223372036854775807', 'a', '9999-12-31 23:59:59.999999'), ok4('1', '-9223372036854775808', 'a', '2000-02-29 12:00:00'), ok4('1', '9007199254740991', 'a', '1900-02-28 23:59:59'), ok4('1', '9007199254740992', 'a', '1969-12-31 23:59:59.999'), ok4('1', '9007199254740993', 'a', '2100-03-01 00:00:00.1'), ok4('1', '-9007199254740993', 'a', '2024-02-29 00:00:00.12'), ok4('1', '999999999', 'a', '2024-06-15 08:09:10.123456'), ok4('1', '1000000000', 'a', '2024-06-15 08:09:10'), ok4('1', '999999999999999', 'a', '1600-02-29 00:00:00'), ok4('1', '1000000000000000', 'a', '0004-02-29 00:00:00'), ok4('1', '00000000000000000000000000009', 'a', '0100-02-28 00:00:00')]));
  add('text-edges', concat([ok4('1', '1', '', '2020-01-01 00:00:00'), ok4('1', '1', 'a'.repeat(63), '2020-01-01 00:00:00'), ok4('1', '1', 'a'.repeat(64), '2020-01-01 00:00:00'), ok4('1', '1', 'a'.repeat(65), '2020-01-01 00:00:00'), ok4('1', '1', 'a'.repeat(5000) + 'é', '2020-01-01 00:00:00'), ok4('1', '1', '\u{feff}bom', '2020-01-01 00:00:00'), ok4('1', '1', '\u{10ffff}\u{1f600}\u0000nul', '2020-01-01 00:00:00'), ok4('1', '1', 'x'.repeat(8) + 'é' + 'y'.repeat(7), '2020-01-01 00:00:00')]));
  { // invalid UTF-8 bytes in a text field: both paths must give the same replacement characters
    const bad = rowBytes([S('1'), S('1'), new Uint8Array([0x61, 0xff, 0xc3, 0x28, 0xe2, 0x82, 0x62]), S('2020-01-01 00:00:00')]);
    add('invalid-utf8', bad);
  }
  add('null-mix', concat([ok4(null, '5', 'a', null), ok4('5', null, null, '2020-01-01 00:00:00'), ok4(null, null, 'z', '2020-01-01 00:00:00')]));
  for (const [i, t] of ['2000-02-29 00:00:00', '1999-12-31 23:59:59.9999999'.slice(0, 26), '2024-12-31 23:59:59.1', '0001-01-01 00:00:00.000001', '1582-10-10 00:00:00', '9999-12-31 23:59:59'].entries()) {
    add('ts-ok-' + i, ok4('1', '1', 'a', t));
    const iso = t.replace(' ', 'T').slice(0, 23); // Date.parse is the independent oracle here: ISO text with at most 3 fraction digits
    cs[cs.length - 1]!.input.expected = [{ id: 1, big: 1n, name: 'a', ts: new Date(Date.parse(iso + 'Z')) }];
  }
  const g8a = genRows(7, 8, 11); cs.push({ name: 'random-m8-small', input: g8a });
  cs.push({ name: 'random-m4-200rows-forces-regrow', input: genRows(200, 4, 12) });
  cs.push({ name: 'random-m8-3000rows', input: genRows(3000, 8, 13) });
  cs.push({ name: 'random-m4-then-smaller', input: genRows(3, 4, 14) });
  // m = 8 with every edge value
  add('m8-edge', rowBytes(['-2147483648', '-9223372036854775808', 'é'.repeat(30), '1970-01-01 00:00:00.123', '2147483647', '9223372036854775807', '', '2038-01-19 03:14:08'].map(S)), 8);
  add('m8-nulls', rowBytes([null, null, null, null, null, '1', null, null].map((x) => (x === null ? null : S(x)))), 8);
  // error cases, one fault each
  const good = concat([ok4('1', '2', 'x', '2020-01-01 00:00:00'), ok4('3', '4', 'y', '2020-01-02 00:00:00'), ok4('5', '6', 'z', '2020-01-03 00:00:00')]);
  const row0 = ok4('1', '2', 'x', '2020-01-01 00:00:00').length;
  add('err-tag', mutate(good, (x) => { x[row0] = 67; }));
  add('err-truncated-tail', good.subarray(0, good.length - 3).slice());
  add('err-short-header', good.subarray(0, row0 + 3).slice());
  add('err-length-too-small', mutate(good, (x) => { x[row0 + 4] = 3; }));
  add('err-ncols', mutate(good, (x) => { x[row0 + 6] = 5; }));
  add('err-field-len-past-end', mutate(good, (x) => { x[row0 + 10] = 0x7f; }));
  add('err-field-len-negative', mutate(good, (x) => { x[row0 + 7] = 0xff; x[row0 + 8] = 0xff; x[row0 + 9] = 0xff; x[row0 + 10] = 0xfe; }));
  add('err-int4-digit', ok4('1x', '2', 'x', '2020-01-01 00:00:00'));
  add('err-int4-empty', ok4('', '2', 'x', '2020-01-01 00:00:00'));
  add('err-int4-minus-only', ok4('-', '2', 'x', '2020-01-01 00:00:00'));
  add('err-int4-plus', ok4('+1', '2', 'x', '2020-01-01 00:00:00'));
  add('err-int4-overflow', ok4('2147483648', '2', 'x', '2020-01-01 00:00:00'));
  add('err-int4-underflow', ok4('-2147483649', '2', 'x', '2020-01-01 00:00:00'));
  add('err-int4-huge', ok4('99999999999999999999999', '2', 'x', '2020-01-01 00:00:00'));
  add('err-int4-space', ok4(' 1', '2', 'x', '2020-01-01 00:00:00'));
  add('err-int8-overflow', ok4('1', '9223372036854775808', 'x', '2020-01-01 00:00:00'));
  add('err-int8-underflow', ok4('1', '-9223372036854775809', 'x', '2020-01-01 00:00:00'));
  add('err-int8-20digits', ok4('1', '18446744073709551616', 'x', '2020-01-01 00:00:00'));
  add('err-int8-digit', ok4('1', '12a', 'x', '2020-01-01 00:00:00'));
  add('err-int8-fraction', ok4('1', '1.5', 'x', '2020-01-01 00:00:00'));
  for (const [i, t] of ['2023-02-29 00:00:00', '2024-13-01 00:00:00', '2024-00-10 00:00:00', '2024-01-00 00:00:00', '2024-01-32 00:00:00', '2024-01-01 24:00:00', '2024-01-01 00:60:00', '2024-01-01 00:00:60', '2024-01-01T00:00:00', '2024-01-01 00:00', '2024-01-01 00:00:00.', '2024-01-01 00:00:00.1234567', '2024-01-01 00:00:00 +01', '0000-01-01 00:00:00', '1900-02-29 00:00:00', 'infinity', '2024-01-01 00:00:0a', '2024-1-01 00:00:00'].entries()) add('err-ts-' + i, ok4('1', '1', 'a', t));
  return cs;
}
function cell(n: number, m: number): CellDef<W1In> {
  return { id: `W1-n${n}-m${m}`, input: genRows(n, m, n * 31 + m), ops: n, opsUnit: 'row', desc: `${n} rows x ${m} columns, text format` };
}

const accelImpl = (name: string, kind: Impl<W1In, Row[]>['kind'], note: string, mk: (env: Env) => ((i: W1In) => Row[]) | string): Impl<W1In, Row[]> => ({ name, kind, note, make: mk });
export const w1: Group<W1In, Row[]> = {
  workload: 'W1',
  id: 'W1',
  impls: [
    { name: 'js-ref', kind: 'ref', note: 'plain loop, o[key] = value, BigInt(string) for int8', make: () => jsRef },
    { name: 'js-lit', kind: 'js', note: 'written out per shape, object literal, number-halves for int8', make: () => jsLit },
    { name: 'js-gen', kind: 'js', note: 'source generated per schema with Function', make: (env) => (env.hasFunction ? jsGen : 'Function is refused on this runtime') },
    accelImpl('wasm', 'accel', 'kernel with copy-in, generic read-back', accel((e) => e.wasm, false, true)),
    accelImpl('wasm-lit', 'accel', 'kernel with copy-in, literal read-back', accel((e) => e.wasm, true, true)),
    accelImpl('wasm-nocopy', 'report', 'as wasm-lit but the input is already in linear memory: an upper bound, not a shippable path', accel((e) => e.wasm, true, false)),
    accelImpl('planted-skip', 'planted', 'kernel built with -DPLANTED_SKIP', accel((e) => e.wasmPlanted, true, true)),
  ],
  cases: allCases,
  cells: () => [cell(10, 4), cell(10, 8), cell(1000, 4), cell(1000, 8), cell(20000, 4), cell(20000, 8)],
  sink(o) { const a = o as Row[]; const l = a[a.length - 1]; return a.length + (l && typeof l.id === 'number' ? l.id : 0); },
  oracle: (i) => i.expected,
};
export { deepEq };
