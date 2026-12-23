// Turns a decoded value and a server reference into one canonical string so they compare exactly.
import type { Col, Parts, TimeParts } from './codec.ts';
import type { RefKind } from './corpus.ts';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
const enc = new TextEncoder();
const f64 = new DataView(new ArrayBuffer(8));
const bits = (v: number) => { f64.setFloat64(0, v); return f64.getBigUint64(0).toString(16); };
function daysFromCivil(y: number, m: number, d: number): number {
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400), yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
}
const epochMicro = (p: Parts) => BigInt(daysFromCivil(p.y, p.mo, p.d) * 86400 + p.h * 3600 + p.mi * 60 + p.s) * 1000000n + BigInt(p.us);
const timeMicro = (t: TimeParts) => { const v = BigInt(t.h * 3600 + t.mi * 60 + t.s) * 1000000n + BigInt(t.us); return t.neg ? -v : v; };

/** Canonical form of a value a decoder returned (temporal values in the "parts" model). */
export function canonValue(col: Col, ref: RefKind, v: unknown): string {
  if (v === null) return 'NULL';
  switch (ref) {
    case 'float': return typeof v === 'number' ? bits(v) : `?${String(v)}`;
    case 'bit': return typeof v === 'bigint' ? String(v) : String(BigInt('0x' + (hex(v as Uint8Array) || '0')));
    case 'str': return hex(typeof v === 'string' ? enc.encode(v) : (v as Uint8Array));
    case 'date': { const p = v as Parts; return `${p.y},${p.mo},${p.d}`; }
    case 'datetime': { const p = v as Parts; return `${p.y},${p.mo},${p.d},${p.h},${p.mi},${p.s},${p.us}`; }
    case 'timestamp': { const p = v as Parts; return p.y === 0 && p.mo === 0 ? 'zero' : String(epochMicro(p)); } // parts read as UTC
    case 'time': return String(timeMicro(v as TimeParts));
    case 'year': return String(v);
    case 'text': return col.kind === 'bytes' ? hex(v as Uint8Array) : String(v);
  }
}
/** Canonical form of the server's reference string. */
export function canonRef(ref: RefKind, s: string | null): string {
  if (s === null) return 'NULL';
  switch (ref) {
    case 'float': return bits(Number(s));
    case 'timestamp': {
      if (s === 'zero') return s;
      const [sec, fr = ''] = s.split('.');
      return String(BigInt(sec!) * 1000000n + BigInt(fr.padEnd(6, '0')));
    }
    case 'time': {
      const [sign, h, m, sec, us] = s.split(',');
      return String(timeMicro({ neg: sign === '-', h: Number(h), mi: Number(m), s: Number(sec), us: Number(us) }));
    }
    case 'date': case 'datetime': return s.split(',').map(Number).join(',');
    default: return s;
  }
}
