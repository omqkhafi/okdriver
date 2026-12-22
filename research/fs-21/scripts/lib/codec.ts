// The decoders under test. Every decoder returns a canonical string, the same shape the SQL reference produces:
//   date: days since 2000-01-01 | timestamp(tz): microseconds since 2000-01-01 (UTC for tz) | inf | -inf
//   timetz: "<microseconds of day>,<offset seconds east>" | interval: "<months>,<days>,<microseconds>" | bytea: hex
export type TypeName = 'date' | 'timestamp' | 'timestamptz' | 'interval' | 'timetz' | 'bytea';
export const TYPES: TypeName[] = ['date', 'timestamp', 'timestamptz', 'interval', 'timetz', 'bytea'];

/** The typed refusal of the text rules: an unexpected shape is never turned into a value. */
export class DecodeRefused extends Error {}

const I32_MAX = 2147483647, I32_MIN = -2147483648;
const I64_MAX = 9223372036854775807n, I64_MIN = -9223372036854775808n;
const toHex = (b: Uint8Array): string => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('hex');
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const need = (b: Uint8Array, n: number) => { if (b.length !== n) throw new DecodeRefused(`binary length ${b.length}, want ${n}`); return view(b); };
const stamp = (b: Uint8Array): string => { const v = need(b, 8).getBigInt64(0); return v === I64_MAX ? 'inf' : v === I64_MIN ? '-inf' : String(v); };

export const binary: Record<TypeName, (b: Uint8Array) => string> = {
  date: (b) => { const v = need(b, 4).getInt32(0); return v === I32_MAX ? 'inf' : v === I32_MIN ? '-inf' : String(v); },
  timestamp: stamp,
  timestamptz: stamp,
  timetz: (b) => { const d = need(b, 12); return `${d.getBigInt64(0)},${-d.getInt32(8)}`; }, // the wire holds seconds WEST
  interval: (b) => {
    const d = need(b, 16); const us = d.getBigInt64(0), days = d.getInt32(8), months = d.getInt32(12);
    if (us === I64_MAX && days === I32_MAX && months === I32_MAX) return 'inf';
    if (us === I64_MIN && days === I32_MIN && months === I32_MIN) return '-inf';
    return `${months},${days},${us}`;
  },
  bytea: toHex,
};

// Days since 2000-01-01 of a proleptic Gregorian date; `y` is astronomical (1 BC = 0).
export const daysFromCivil = (y: number, m: number, d: number): number => {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400), yoe = yy - era * 400;
  const doy = Math.floor((153 * (m > 2 ? m - 3 : m + 9) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 730425;
};
const frac = (f: string | undefined): number => (f ? Number(f.padEnd(6, '0')) : 0);
const clock = (h: string, m: string, s: string, f?: string): bigint => BigInt(h) * 3600000000n + BigInt(Number(m) * 60000000 + Number(s) * 1000000 + frac(f));
const offset = (sign: string, h: string, m?: string, s?: string): number => (sign === '-' ? -1 : 1) * (Number(h) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0));

const DATE = /^(\d{4,})-(\d\d)-(\d\d)( BC)?$/;
const TS = /^(\d{4,})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d{1,6}))?( BC)?$/;
const TSTZ = /^(\d{4,})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d{1,6}))?([+-])(\d\d)(?::(\d\d))?(?::(\d\d))?( BC)?$/;
const TIMETZ = /^(\d\d):(\d\d):(\d\d)(?:\.(\d{1,6}))?([+-])(\d\d)(?::(\d\d))?(?::(\d\d))?$/;
const PGIV = /^(?:([+-]?\d+) years?)?(?: ?([+-]?\d+) mons?)?(?: ?([+-]?\d+) days?)?(?: ?([+-])?(\d{2,}):(\d\d):(\d\d)(?:\.(\d{1,6}))?)?$/;
const must = (re: RegExp, s: string): RegExpExecArray => { const m = re.exec(s); if (!m) throw new DecodeRefused(`unexpected text shape`); return m; };
const civil = (y: string, mo: string, d: string, bc: string | undefined) => daysFromCivil(bc ? 1 - Number(y) : Number(y), Number(mo), Number(d));
const infinity = (s: string): string | null => (s === 'infinity' ? 'inf' : s === '-infinity' ? '-inf' : null);

export const strictText: Record<TypeName, (s: string) => string> = {
  date: (s) => infinity(s) ?? (() => { const m = must(DATE, s); return String(civil(m[1]!, m[2]!, m[3]!, m[4])); })(),
  timestamp: (s) => infinity(s) ?? (() => { const m = must(TS, s); return String(BigInt(civil(m[1]!, m[2]!, m[3]!, m[8])) * 86400000000n + clock(m[4]!, m[5]!, m[6]!, m[7])); })(),
  timestamptz: (s) => infinity(s) ?? (() => {
    const m = must(TSTZ, s);
    return String(BigInt(civil(m[1]!, m[2]!, m[3]!, m[12])) * 86400000000n + clock(m[4]!, m[5]!, m[6]!, m[7]) - BigInt(offset(m[8]!, m[9]!, m[10], m[11])) * 1000000n);
  })(),
  timetz: (s) => { const m = must(TIMETZ, s); return `${clock(m[1]!, m[2]!, m[3]!, m[4])},${offset(m[5]!, m[6]!, m[7], m[8])}`; },
  interval: (s) => infinity(s) ?? (() => {
    const m = must(PGIV, s);
    if (s === '') throw new DecodeRefused('empty interval');
    const t = m[5] === undefined ? 0n : (m[4] === '-' ? -1n : 1n) * clock(m[5], m[6]!, m[7]!, m[8]);
    return `${Number(m[1] ?? 0) * 12 + Number(m[2] ?? 0)},${Number(m[3] ?? 0)},${t}`;
  })(),
  bytea: (s) => { if (!/^\\x(?:[0-9a-f]{2})*$/.test(s)) throw new DecodeRefused('bytea is not hex'); return s.slice(2); },
};

// Control only (T0): the careless reading that takes the fields it recognises and ignores the rest.
const ymd = (s: string) => { const m = /(\d+)\D(\d+)\D(\d+)/.exec(s); return m ? daysFromCivil(/ BC/.test(s) ? 1 - Number(m[1]) : Number(m[1]), Number(m[2]), Number(m[3])) : NaN; };
const hms = (s: string) => { const m = /(\d+):(\d\d):(\d\d)(?:\.(\d{1,6}))?/.exec(s); return m ? clock(m[1]!, m[2]!, m[3]!, m[4]) : 0n; };
const off = (s: string) => { const m = /\d:\d\d(?:\.\d+)?([+-])(\d\d)(?::(\d\d))?(?::(\d\d))?/.exec(s); return m ? offset(m[1]!, m[2]!, m[3], m[4]) : 0; };
export const lenientText: Record<TypeName, (s: string) => string> = {
  date: (s) => infinity(s) ?? String(ymd(s)),
  timestamp: (s) => infinity(s) ?? String(BigInt(ymd(s) || 0) * 86400000000n + hms(s)),
  timestamptz: (s) => infinity(s) ?? String(BigInt(ymd(s) || 0) * 86400000000n + hms(s) - BigInt(off(s)) * 1000000n),
  timetz: (s) => `${hms(s)},${off(s)}`,
  interval: (s) => infinity(s) ?? (() => {
    const n = (u: string) => Number(new RegExp(`([+-]?\\d+) ${u}`).exec(s)?.[1] ?? 0);
    const t = /([+-])?(\d+:\d\d:\d\d(?:\.\d+)?)/.exec(s);
    return `${n('year') * 12 + n('mon')},${n('day')},${t ? (t[1] === '-' ? -1n : 1n) * hms(t[2]!) : 0n}`;
  })(),
  bytea: (s) => toHex(Buffer.from(s.slice(2), 'hex')),
};
