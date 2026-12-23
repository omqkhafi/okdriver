// Decoders under test: strict text, strict binary and a deliberately careless "lax" text parser, for one row payload
// (MySQL/MariaDB text row or binary row). No server state is read: a column's definition is all they see.
// Portable on Node, Bun and workerd (no Buffer, no imports).

export type Kind = 'int' | 'i64' | 'i64n' | 'year' | 'f32' | 'f64' | 'dec' | 'bit' | 'str' | 'json' | 'bytes' | 'date' | 'datetime' | 'time';
export type Model = 'string' | 'parts';
export type Fmt = 'text' | 'binary';
export interface ColDef { name: string; type: number; flags: number; charset: number; decimals: number }
export interface Col { name: string; kind: Kind; unsigned: boolean; decimals: number; width: number /* binary fixed width, 0 = variable */; lenKind: 'lenenc' | 'u8' | 'fixed' }
export interface Parts { y: number; mo: number; d: number; h: number; mi: number; s: number; us: number }
export interface TimeParts { neg: boolean; h: number; mi: number; s: number; us: number }

export class Refused extends Error { constructor(m: string) { super(m); this.name = 'Refused'; } }
export class ParseFail extends Error { constructor(m: string) { super(m); this.name = 'ParseFail'; } }

const UNSIGNED = 32, BINARY_COLLATION = 63;
const fixed: Record<number, number> = { 1: 1, 2: 2, 3: 4, 9: 4, 8: 8, 4: 4, 5: 8, 13: 2 };

/** Build the plan from column definitions. `utf8Ids` is the server's set of utf8mb3/utf8mb4 collation ids; a
 *  string column in any other non-binary collation is refused (the strict gate on character_set_results). */
export function planColumn(c: ColDef, utf8Ids: ReadonlySet<number>, strict: boolean, opts: { bigintAsNumber?: boolean } = {}): Col {
  let kind: Kind;
  const unsigned = (c.flags & UNSIGNED) !== 0;
  const stringish = () => {
    if (c.charset === BINARY_COLLATION) return 'bytes' as const;
    if (strict && !utf8Ids.has(c.charset)) throw new Refused(`column ${c.name}: result collation ${c.charset} is not utf8`);
    return 'str' as const;
  };
  switch (c.type) {
    case 1: case 2: case 3: case 9: kind = 'int'; break;
    case 8: kind = opts.bigintAsNumber ? 'i64n' : 'i64'; break;
    case 13: kind = 'year'; break;
    case 4: kind = 'f32'; break;
    case 5: kind = 'f64'; break;
    case 0: case 246: kind = 'dec'; break;
    case 16: kind = 'bit'; break;
    case 245: kind = 'json'; break; // MySQL JSON: collation 63, content is utf8mb4 text
    case 10: kind = 'date'; break;
    case 7: case 12: kind = 'datetime'; break;
    case 11: kind = 'time'; break;
    default: kind = stringish();
  }
  const temporal = kind === 'date' || kind === 'datetime' || kind === 'time';
  const width = fixed[c.type] ?? 0;
  return { name: c.name, kind, unsigned, decimals: c.decimals, width, lenKind: width ? 'fixed' : temporal ? 'u8' : 'lenenc' };
}

// ------------------------------------------------------------------ primitives
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
// Bytes to string the fastest way each runtime has, so that text decoding is not handicapped: Buffer's
// latin1Slice on Node and Bun, a character loop (short) or TextDecoder (long) where there is no Buffer (workerd).
const latin1Slice = (globalThis as { Buffer?: { prototype: { latin1Slice?: (this: Uint8Array, s: number, e: number) => string } } }).Buffer?.prototype.latin1Slice;
const long = new TextDecoder();
export const ascii: (u: Uint8Array, s: number, n: number) => string = latin1Slice
  ? (u, s, n) => latin1Slice.call(u, s, s + n)
  : (u, s, n) => {
      if (n > 24) return long.decode(u.subarray(s, s + n));
      let r = '';
      for (let i = 0; i < n; i++) r += String.fromCharCode(u[s + i]!);
      return r;
    };
function digits(u: Uint8Array, s: number, n: number): number {
  let v = 0;
  for (let i = 0; i < n; i++) {
    const c = u[s + i]! - 48;
    if (c < 0 || c > 9) throw new ParseFail(`expected a digit, got byte ${u[s + i]}`);
    v = v * 10 + c;
  }
  return v;
}
function expect(u: Uint8Array, at: number, ch: number): void { if (u[at] !== ch) throw new ParseFail(`expected '${String.fromCharCode(ch)}'`); }
const p2 = (n: number) => (n < 10 ? '0' + n : String(n));
const p4 = (n: number) => (n < 10 ? '000' + n : n < 100 ? '00' + n : n < 1000 ? '0' + n : String(n));
function frac(us: number, decimals: number): string {
  if (!decimals) return '';
  return '.' + String(us + 1000000).slice(1, 1 + decimals);
}

// ------------------------------------------------------------------ strict text
export function textInt(u: Uint8Array, s: number, n: number): number {
  if (u[s] === 45) return -digits(u, s + 1, n - 1);
  return digits(u, s, n);
}
const textI64 = (u: Uint8Array, s: number, n: number): bigint => {
  if (u[s] === 45) digits(u, s + 1, n - 1); else digits(u, s, n);
  return BigInt(ascii(u, s, n));
};
const textI64n = (u: Uint8Array, s: number, n: number): number => {
  const v = textInt(u, s, n);
  if (!Number.isSafeInteger(v)) throw new ParseFail('integer outside the safe range');
  return v;
};
const textFloat = (u: Uint8Array, s: number, n: number): number => {
  const v = Number(ascii(u, s, n));
  if (n === 0 || Number.isNaN(v)) throw new ParseFail('not a number');
  return v;
};
const textString = (u: Uint8Array, s: number, n: number): string => utf8.decode(u.subarray(s, s + n));
const textBytes = (u: Uint8Array, s: number, n: number): Uint8Array => u.slice(s, s + n);
const textDec = (u: Uint8Array, s: number, n: number): string => {
  let i = s + (u[s] === 45 ? 1 : 0), seenDot = false, count = 0;
  for (; i < s + n; i++) {
    const c = u[i]!;
    if (c === 46 && !seenDot && count) { seenDot = true; count = 0; continue; }
    if (c < 48 || c > 57) throw new ParseFail('not a decimal');
    count++;
  }
  if (!count) throw new ParseFail('not a decimal');
  return ascii(u, s, n);
};

/** Shape check for 'YYYY-MM-DD[ HH:MM:SS[.f{d}]]'; returns nothing, throws on any other shape. */
function checkDateShape(u: Uint8Array, s: number, n: number, time: boolean, d: number): void {
  const want = time ? 19 + (d ? d + 1 : 0) : 10;
  if (n !== want) throw new ParseFail(`length ${n}, expected ${want}`);
  digits(u, s, 4); expect(u, s + 4, 45); digits(u, s + 5, 2); expect(u, s + 7, 45); digits(u, s + 8, 2);
  if (!time) return;
  expect(u, s + 10, 32); digits(u, s + 11, 2); expect(u, s + 13, 58); digits(u, s + 14, 2); expect(u, s + 16, 58); digits(u, s + 17, 2);
  if (d) { expect(u, s + 19, 46); digits(u, s + 20, d); }
}
function textParts(u: Uint8Array, s: number, n: number, time: boolean, d: number): Parts {
  checkDateShape(u, s, n, time, d);
  return {
    y: digits(u, s, 4), mo: digits(u, s + 5, 2), d: digits(u, s + 8, 2),
    h: time ? digits(u, s + 11, 2) : 0, mi: time ? digits(u, s + 14, 2) : 0, s: time ? digits(u, s + 17, 2) : 0,
    us: time && d ? digits(u, s + 20, d) * 10 ** (6 - d) : 0,
  };
}
function textTimeParts(u: Uint8Array, s: number, n: number, d: number): TimeParts {
  let i = s;
  const end = s + n;
  const neg = u[i] === 45;
  if (neg) i++;
  let hl = 0;
  while (u[i + hl] !== 58 && i + hl < end) hl++;
  if (hl < 2 || hl > 3) throw new ParseFail('hour width');
  if (end - i !== hl + 6 + (d ? d + 1 : 0)) throw new ParseFail('time length');
  const h = digits(u, i, hl);
  i += hl;
  expect(u, i, 58); const mi = digits(u, i + 1, 2); expect(u, i + 3, 58); const sec = digits(u, i + 4, 2);
  let us = 0;
  if (d) { expect(u, i + 6, 46); us = digits(u, i + 7, d) * 10 ** (6 - d); }
  return { neg, h, mi, s: sec, us };
}

// ------------------------------------------------------------------ strict binary
function binParts(u: Uint8Array, dv: DataView, s: number, n: number, time: boolean): Parts {
  if (n !== 0 && n !== 4 && n !== 7 && n !== 11) throw new ParseFail(`temporal length ${n}`);
  return {
    y: n ? dv.getUint16(s, true) : 0, mo: n ? u[s + 2]! : 0, d: n ? u[s + 3]! : 0,
    h: time && n >= 7 ? u[s + 4]! : 0, mi: time && n >= 7 ? u[s + 5]! : 0, s: time && n >= 7 ? u[s + 6]! : 0,
    us: time && n === 11 ? dv.getUint32(s + 7, true) : 0,
  };
}
function binTimeParts(u: Uint8Array, dv: DataView, s: number, n: number): TimeParts {
  if (n !== 0 && n !== 8 && n !== 12) throw new ParseFail(`time length ${n}`);
  if (n === 0) return { neg: false, h: 0, mi: 0, s: 0, us: 0 };
  return { neg: u[s] === 1, h: dv.getUint32(s + 1, true) * 24 + u[s + 5]!, mi: u[s + 6]!, s: u[s + 7]!, us: n === 12 ? dv.getUint32(s + 8, true) : 0 };
}
export const dateStr = (p: Parts, time: boolean, d: number): string =>
  time ? `${p4(p.y)}-${p2(p.mo)}-${p2(p.d)} ${p2(p.h)}:${p2(p.mi)}:${p2(p.s)}${frac(p.us, d)}` : `${p4(p.y)}-${p2(p.mo)}-${p2(p.d)}`;
export const timeStr = (p: TimeParts, d: number): string => `${p.neg ? '-' : ''}${p2(p.h)}:${p2(p.mi)}:${p2(p.s)}${frac(p.us, d)}`;

// ------------------------------------------------------------------ value functions per column
export type TextFn = (u: Uint8Array, s: number, n: number) => unknown;
export type BinFn = (u: Uint8Array, dv: DataView, s: number, n: number) => unknown;

export function textFn(c: Col, model: Model): TextFn {
  const d = c.decimals > 6 ? 0 : c.decimals;
  switch (c.kind) {
    case 'int': case 'year': return textInt;
    case 'i64': return textI64;
    case 'i64n': return textI64n;
    case 'f32': case 'f64': return textFloat;
    case 'dec': return textDec;
    case 'bit': case 'bytes': return textBytes;
    case 'str': case 'json': return textString;
    case 'date': return model === 'parts' ? (u, s, n) => textParts(u, s, n, false, 0) : (u, s, n) => (checkDateShape(u, s, n, false, 0), ascii(u, s, n));
    case 'datetime': return model === 'parts' ? (u, s, n) => textParts(u, s, n, true, d) : (u, s, n) => (checkDateShape(u, s, n, true, d), ascii(u, s, n));
    case 'time': return model === 'parts' ? (u, s, n) => textTimeParts(u, s, n, d) : (u, s, n) => (textTimeParts(u, s, n, d), ascii(u, s, n));
  }
}
export function binFn(c: Col, model: Model): BinFn {
  const d = c.decimals > 6 ? 0 : c.decimals;
  switch (c.kind) {
    case 'int':
      if (c.width === 1) return c.unsigned ? (_u, dv, s) => dv.getUint8(s) : (_u, dv, s) => dv.getInt8(s);
      if (c.width === 2) return c.unsigned ? (_u, dv, s) => dv.getUint16(s, true) : (_u, dv, s) => dv.getInt16(s, true);
      return c.unsigned ? (_u, dv, s) => dv.getUint32(s, true) : (_u, dv, s) => dv.getInt32(s, true);
    case 'year': return (_u, dv, s) => dv.getUint16(s, true);
    case 'i64': return c.unsigned ? (_u, dv, s) => dv.getBigUint64(s, true) : (_u, dv, s) => dv.getBigInt64(s, true);
    case 'i64n': return (_u, dv, s) => {
      const hi = c.unsigned ? dv.getUint32(s + 4, true) : dv.getInt32(s + 4, true);
      const v = hi * 4294967296 + dv.getUint32(s, true);
      if (!Number.isSafeInteger(v)) throw new ParseFail('integer outside the safe range');
      return v;
    };
    case 'f32': return (_u, dv, s) => dv.getFloat32(s, true);
    case 'f64': return (_u, dv, s) => dv.getFloat64(s, true);
    case 'dec': case 'bit': case 'bytes': case 'str': case 'json': { const t = textFn(c, model); return (u, _dv, s, n) => t(u, s, n); }
    case 'date': return model === 'parts' ? (u, dv, s, n) => binParts(u, dv, s, n, false) : (u, dv, s, n) => dateStr(binParts(u, dv, s, n, false), false, 0);
    case 'datetime': return model === 'parts' ? (u, dv, s, n) => binParts(u, dv, s, n, true) : (u, dv, s, n) => dateStr(binParts(u, dv, s, n, true), true, d);
    case 'time': return model === 'parts' ? (u, dv, s, n) => binTimeParts(u, dv, s, n) : (u, dv, s, n) => timeStr(binTimeParts(u, dv, s, n), d);
  }
}

// ------------------------------------------------------------------ lax text: what a careless decoder does
export function laxFn(c: Col): TextFn {
  const s8 = (u: Uint8Array, s: number, n: number) => new TextDecoder().decode(u.subarray(s, s + n)); // never fails
  switch (c.kind) {
    case 'int': case 'i64': case 'i64n': case 'year': case 'f32': case 'f64': return (u, s, n) => Number(s8(u, s, n));
    case 'dec': return (u, s, n) => String(Number(s8(u, s, n)));
    case 'bit': return (u, s) => BigInt(u[s] ?? 0); // the common "BIT is a boolean byte" shortcut
    case 'bytes': return (u, s, n) => u.slice(s, s + n);
    case 'str': case 'json': return s8;
    case 'date': case 'datetime': return (u, s, n) => {
      const t = s8(u, s, n);
      const v = new Date(t.length > 10 ? t.replace(' ', 'T') + 'Z' : t + 'T00:00:00Z');
      return Number.isNaN(v.getTime()) ? null : { y: v.getUTCFullYear(), mo: v.getUTCMonth() + 1, d: v.getUTCDate(), h: v.getUTCHours(), mi: v.getUTCMinutes(), s: v.getUTCSeconds(), us: v.getUTCMilliseconds() * 1000 };
    };
    case 'time': return (u, s, n) => {
      const t = s8(u, s, n), [h, m, sec] = t.split(':');
      return { neg: Number(h) < 0, h: Math.abs(Number(h)), mi: Number(m), s: Math.floor(Number(sec)), us: Math.round((Number(sec) % 1) * 1e6) };
    };
  }
}

// ------------------------------------------------------------------ row decoders
export type Row = Record<string, unknown>;
export type RowDecoder = (u: Uint8Array, dv: DataView, p: number) => Row;

/** One generic loop over the plan (row object built with dynamic keys). */
export function interp(cols: Col[], fmt: Fmt, model: Model, lax = false): RowDecoder {
  const n = cols.length;
  if (fmt === 'text') {
    const fns = cols.map((c) => (lax ? laxFn(c) : textFn(c, model)));
    return (u, dv, p) => {
      const row: Row = {};
      for (let i = 0; i < n; i++) {
        let len = u[p]!;
        if (len === 0xfb) { p++; row[cols[i]!.name] = null; continue; }
        if (len < 0xfb) p++;
        else if (len === 0xfc) { len = dv.getUint16(p + 1, true); p += 3; }
        else if (len === 0xfd) { len = dv.getUint16(p + 1, true) + u[p + 3]! * 65536; p += 4; }
        else { len = dv.getUint32(p + 1, true); p += 9; }
        row[cols[i]!.name] = fns[i]!(u, p, len);
        p += len;
      }
      return row;
    };
  }
  const fns = cols.map((c) => binFn(c, model));
  const bm = (n + 9) >> 3;
  return (u, dv, p) => {
    if (u[p] !== 0) throw new ParseFail('binary row header');
    const map = p + 1;
    p += 1 + bm;
    const row: Row = {};
    for (let i = 0; i < n; i++) {
      const c = cols[i]!;
      if (u[map + ((i + 2) >> 3)]! & (1 << ((i + 2) & 7))) { row[c.name] = null; continue; }
      let len = c.width;
      if (c.lenKind === 'u8') len = u[p++]!;
      else if (c.lenKind === 'lenenc') {
        len = u[p]!;
        if (len < 0xfb) p++;
        else if (len === 0xfc) { len = dv.getUint16(p + 1, true); p += 3; }
        else if (len === 0xfd) { len = dv.getUint16(p + 1, true) + u[p + 3]! * 65536; p += 4; }
        else { len = dv.getUint32(p + 1, true); p += 9; }
      }
      row[c.name] = fns[i]!(u, dv, p, len);
      p += len;
    }
    return row;
  };
}

const LENENC = (v: string) => `if(${v}<251)p++;else if(${v}===252){${v}=dv.getUint16(p+1,true);p+=3}else if(${v}===253){${v}=dv.getUint16(p+1,true)+u[p+3]*65536;p+=4}else{${v}=dv.getUint32(p+1,true);p+=9}`;
/** The same plan as generated source (one block per column, object literal at the end). */
export function genSource(cols: Col[], fmt: Fmt): string {
  const n = cols.length, out: string[] = [];
  const inline = (c: Col): string | null => {
    const U = c.unsigned;
    if (c.kind === 'int') return c.width === 1 ? (U ? 'u[p]' : 'dv.getInt8(p)') : c.width === 2 ? (U ? 'dv.getUint16(p,true)' : 'dv.getInt16(p,true)') : U ? 'dv.getUint32(p,true)' : 'dv.getInt32(p,true)';
    if (c.kind === 'year') return 'dv.getUint16(p,true)';
    if (c.kind === 'i64') return U ? 'dv.getBigUint64(p,true)' : 'dv.getBigInt64(p,true)';
    if (c.kind === 'f32') return 'dv.getFloat32(p,true)';
    if (c.kind === 'f64') return 'dv.getFloat64(p,true)';
    return null;
  };
  if (fmt === 'binary') out.push(`if(u[p]!==0)throw new Error('binary row header');const m=p+1;p+=${1 + ((n + 9) >> 3)};`);
  cols.forEach((c, i) => {
    if (fmt === 'text') {
      out.push(`let v${i}=null,l${i}=u[p];if(l${i}===251){p++}else{${LENENC('l' + i)};v${i}=f[${i}](u,p,l${i});p+=l${i}}`);
      return;
    }
    const nul = `u[m+${(i + 2) >> 3}]&${1 << ((i + 2) & 7)}`;
    const code = inline(c);
    if (code) out.push(`let v${i}=null;if(!(${nul})){v${i}=${code};p+=${c.width}}`);
    else if (c.lenKind === 'fixed') out.push(`let v${i}=null;if(!(${nul})){v${i}=f[${i}](u,dv,p,${c.width});p+=${c.width}}`);
    else if (c.lenKind === 'u8') out.push(`let v${i}=null;if(!(${nul})){const l=u[p++];v${i}=f[${i}](u,dv,p,l);p+=l}`);
    else out.push(`let v${i}=null;if(!(${nul})){let l=u[p];${LENENC('l')};v${i}=f[${i}](u,dv,p,l);p+=l}`);
  });
  out.push(`return {${cols.map((c, i) => `${JSON.stringify(c.name)}:v${i}`).join(',')}};`);
  return `return function row(u,dv,p){${out.join('\n')}}`;
}
export function jit(cols: Col[], fmt: Fmt, model: Model): RowDecoder {
  const fns = cols.map((c) => (fmt === 'text' ? textFn(c, model) : binFn(c, model)));
  return new Function('f', genSource(cols, fmt))(fns) as RowDecoder;
}

/** All rows of a buffer of consecutive packets (3-byte length, sequence id, payload). */
export function decodeAll(u: Uint8Array, dv: DataView, row: RowDecoder): Row[] {
  const out: Row[] = [];
  for (let p = 0; p < u.length; ) {
    const len = dv.getUint16(p, true) + u[p + 2]! * 65536;
    out.push(row(u, dv, p + 4));
    p += 4 + len;
  }
  return out;
}
