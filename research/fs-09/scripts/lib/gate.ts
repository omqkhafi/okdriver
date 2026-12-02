// Correctness gate. Every back end x format must produce the values the server holds (reference computed by SQL at capture time), and all back ends must agree on mutated inputs.
import type { Decode } from './backends.ts';
import type { Fmt, TypeName } from './plan.ts';
import { OIDS } from './plan.ts';

export interface CellFixture {
  types: TypeName[]; oids: number[]; rows: number; nonBench: number; expected: (string | null)[][];
  data: { text: Uint8Array; binary: Uint8Array }; benchOffset: { text: number; binary: number };
}
export interface Fixture { meta: Record<string, unknown>; cells: Record<string, CellFixture> }

const b64 = (s: string): Uint8Array => { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
export function loadFixture(json: { meta: Record<string, unknown>; cells: Record<string, any> }): Fixture {
  const cells: Record<string, CellFixture> = {};
  for (const [id, c] of Object.entries(json.cells)) {
    cells[id] = { types: c.types, oids: c.oids, rows: c.rows, nonBench: c.nonBench, expected: c.expected, data: { text: b64(c.text), binary: b64(c.binary) }, benchOffset: { text: c.textBenchOffset, binary: c.binaryBenchOffset } };
  }
  return { meta: json.meta, cells };
}

const hex = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i++) s += (u[i]! < 16 ? '0' : '') + u[i]!.toString(16); return s; };
const f8 = new DataView(new ArrayBuffer(8));
const enc = new TextEncoder();
/** The decoded value as the same canonical text SQL produced; null when the shape is wrong. */
export function canon(t: TypeName, v: unknown): string | null | undefined {
  if (v === null) return null;
  switch (t) {
    case 'int2': case 'int4': case 'int8n': return typeof v === 'number' ? (Object.is(v, -0) ? '-0' : String(v)) : undefined;
    case 'int8b': return typeof v === 'bigint' ? String(v) : undefined;
    case 'float8': if (typeof v !== 'number') return undefined; f8.setFloat64(0, Number.isNaN(v) ? NaN : v); return Number.isNaN(v) ? '7ff8000000000000' : hex(new Uint8Array(f8.buffer));
    case 'numeric': case 'uuid': return typeof v === 'string' ? v : undefined;
    case 'bool': return typeof v === 'boolean' ? String(v) : undefined;
    case 'text': return typeof v === 'string' ? hex(enc.encode(v)) : undefined;
    case 'timestamptz': return v instanceof Date ? String(v.getTime()) : undefined;
    case 'date': return v instanceof Date ? String(v.getTime() / 86400000) : undefined;
    case 'bytea': return v instanceof Uint8Array ? hex(v) : undefined;
    case 'jsonb': return JSON.stringify(v);
  }
}
/** jsonb: the document `null` and SQL NULL are both `null` in a plain row object (a property of the value model, not of a decoder), so they compare equal. */
const expectCanon = (t: TypeName, e: string | null): string | null => (e !== null && t === 'jsonb' ? (e === 'null' ? null : JSON.stringify(JSON.parse(e))) : e);

/** Compares decoded rows with the server's reference values; returns the first problems. */
export function checkRows(types: TypeName[], rows: Record<string, unknown>[], expected: (string | null)[][]): { checked: number; failed: number; first: string[] } {
  let checked = 0; let failed = 0; const first: string[] = [];
  const bad = (m: string) => { failed++; if (first.length < 3) first.push(m); };
  if (rows.length !== expected.length) { bad(`row count ${rows.length} != ${expected.length}`); return { checked, failed, first }; }
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    checked += types.length;
    const keys = Object.keys(row);
    if (keys.length !== types.length || keys.some((k, i) => k !== `c${i}`)) { bad(`row ${r}: keys ${keys.join(',')}`); continue; }
    for (let c = 0; c < types.length; c++) {
      const got = canon(types[c]!, row[`c${c}`]);
      const want = expectCanon(types[c]!, expected[r]![c]!);
      if (got !== want) bad(`row ${r} col ${c} ${types[c]}: got ${String(got)} want ${String(want)}`);
    }
  }
  return { checked, failed, first };
}

/** A signature of an outcome (rows or the error) for comparing back ends with each other on inputs that have no reference. */
export function outcome(f: () => Record<string, unknown>[]): string {
  try {
    const rows = f();
    const sig = (v: unknown): string => v === null ? 'N' : typeof v === 'bigint' ? 'B' + v : typeof v === 'number' ? 'n' + (Object.is(v, -0) ? '-0' : v) : typeof v === 'string' ? 's' + v : typeof v === 'boolean' ? 'b' + v :
      v instanceof Date ? 'D' + v.getTime() : v instanceof Uint8Array ? 'U' + hex(v) : 'J' + JSON.stringify(v);
    return rows.map((r) => Object.keys(r).map((k) => k + '=' + sig(r[k])).join(';')).join('|');
  } catch (e) { const x = e as { code?: string; name?: string }; return 'throws ' + (x.code ?? x.name); }
}

/** Mutated copies of the first messages of a buffer: one fault each. */
export function mutations(data: Uint8Array, benchOffset: number): { name: string; bytes: Uint8Array }[] {
  const dv0 = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const m1 = 1 + dv0.getInt32(benchOffset + 1);
  const two = data.slice(benchOffset, benchOffset + m1 * 2 > data.length ? data.length : benchOffset + m1 + 1 + dv0.getInt32(benchOffset + m1 + 1));
  const out: { name: string; bytes: Uint8Array }[] = [{ name: 'clean-2-rows', bytes: two }];
  const mut = (name: string, f: (b: Uint8Array, dv: DataView) => Uint8Array | void) => { const c = two.slice(); const r = f(c, new DataView(c.buffer)); out.push({ name, bytes: r ?? c }); };
  mut('bad-tag', (b) => { b[0] = 88; });
  mut('truncated', (b) => b.slice(0, b.length - 3));
  mut('truncated-header', (b) => b.slice(0, 5));
  mut('ncols+1', (_b, dv) => { dv.setInt16(5, dv.getInt16(5) + 1); });
  mut('ncols-1', (_b, dv) => { dv.setInt16(5, dv.getInt16(5) - 1); });
  mut('field-len+1000', (_b, dv) => { dv.setInt32(7, dv.getInt32(7) + 1000); });
  mut('field-len-1', (_b, dv) => { const n = dv.getInt32(7); if (n > 0) dv.setInt32(7, n - 1); });
  mut('field-len-0', (_b, dv) => { dv.setInt32(7, 0); });
  mut('first-byte-garbage', (b) => { if (dv0.getInt32(7 + benchOffset) > 0) b[11] = 120; });
  mut('msg-len-short', (_b, dv) => { dv.setInt32(1, dv.getInt32(1) - 1); });
  mut('msg-len-long', (_b, dv) => { dv.setInt32(1, dv.getInt32(1) + 1); });
  return out;
}

/** Plan against the server's own column types: a plan that does not match the RowDescription is refused before any decoding. */
export function planMatchesServer(types: TypeName[], oids: number[]): string | null {
  for (let i = 0; i < types.length; i++) if (!OIDS[types[i]!].includes(oids[i]!)) return `column ${i}: plan says ${types[i]}, server sends oid ${oids[i]}`;
  return null;
}

export type Impl = { name: string; decode: Decode };
/** Hand-built messages for the range rules and the int8 number variant (not in the server data: the server cannot send them in a 'safe' column). */
export function crafted(): { name: string; type: TypeName; fmt: Fmt; payload: number[]; expect: string }[] {
  const be8 = (hi: number, lo: number) => [hi >>> 24 & 255, hi >>> 16 & 255, hi >>> 8 & 255, hi & 255, lo >>> 24 & 255, lo >>> 16 & 255, lo >>> 8 & 255, lo & 255];
  const txt = (s: string) => [...enc.encode(s)];
  const list: { name: string; type: TypeName; fmt: Fmt; payload: number[]; expect: string }[] = [
    { name: 'int8n binary 2^53-1', type: 'int8n', fmt: 'binary', payload: be8(0x1fffff, 0xffffffff), expect: 'n9007199254740991' },
    { name: 'int8n binary 2^53', type: 'int8n', fmt: 'binary', payload: be8(0x200000, 0), expect: 'throws range' },
    { name: 'int8n binary -2^53', type: 'int8n', fmt: 'binary', payload: be8(0xffe00000 | 0, 0), expect: 'throws range' },
    { name: 'int8n text 2^53', type: 'int8n', fmt: 'text', payload: txt('9007199254740992'), expect: 'throws range' },
    { name: 'int8n text -(2^53-1)', type: 'int8n', fmt: 'text', payload: txt('-9007199254740991'), expect: 'n-9007199254740991' },
    { name: 'int8n text 19 digits', type: 'int8n', fmt: 'text', payload: txt('1234567890123456789'), expect: 'throws range' },
    { name: 'int8b text int64 min', type: 'int8b', fmt: 'text', payload: txt('-9223372036854775808'), expect: 'B-9223372036854775808' },
    { name: 'int8b binary int64 max', type: 'int8b', fmt: 'binary', payload: be8(0x7fffffff, 0xffffffff), expect: 'B9223372036854775807' },
    { name: 'int4 text bad digit', type: 'int4', fmt: 'text', payload: txt('12x'), expect: 'throws digit' },
    { name: 'int4 text minus only', type: 'int4', fmt: 'text', payload: txt('-'), expect: 'throws digit' },
    { name: 'int4 text empty', type: 'int4', fmt: 'text', payload: [], expect: 'throws digit' },
    { name: 'int4 binary 3 bytes', type: 'int4', fmt: 'binary', payload: [0, 0, 1], expect: 'throws len' },
    { name: 'int8b binary 4 bytes', type: 'int8b', fmt: 'binary', payload: [0, 0, 0, 1], expect: 'throws len' },
    { name: 'bool binary 2 bytes', type: 'bool', fmt: 'binary', payload: [1, 0], expect: 'throws len' },
    { name: 'jsonb binary version 2', type: 'jsonb', fmt: 'binary', payload: [2, 123, 125], expect: 'throws ver' },
    { name: 'jsonb binary {}', type: 'jsonb', fmt: 'binary', payload: [1, 123, 125], expect: 'J{}' },
    { name: 'bytea text odd digits', type: 'bytea', fmt: 'text', payload: txt('\\xabc'), expect: 'throws len' },
    { name: 'bytea text bad digit', type: 'bytea', fmt: 'text', payload: txt('\\xzz'), expect: 'throws digit' },
    { name: 'numeric binary short', type: 'numeric', fmt: 'binary', payload: [0, 1, 0, 0], expect: 'throws len' },
    { name: 'uuid binary 15 bytes', type: 'uuid', fmt: 'binary', payload: new Array(15).fill(0), expect: 'throws len' },
  ];
  return list.map((c) => ({ ...c, expect: c.expect.startsWith('throws') ? c.expect : 'c0=' + c.expect }));
}
export function craftedMessage(payload: number[]): Uint8Array {
  const n = payload.length;
  const out = new Uint8Array(1 + 4 + 2 + 4 + n);
  const dv = new DataView(out.buffer);
  out[0] = 68; dv.setInt32(1, 4 + 2 + 4 + n); dv.setInt16(5, 1); dv.setInt32(7, n); out.set(payload, 11);
  return out;
}
