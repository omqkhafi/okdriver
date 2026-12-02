// SQL that builds the fixture tables inside PostgreSQL and the SQL that reads the same values back as canonical text (the reference the decoders are checked against).
import type { TypeName } from './plan.ts';

export const BENCH_ROWS = 128;
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
/** Pseudo-random non-negative bigint from (row, column), deterministic, computed by the server. */
const R = (k: number) => `fs09.r(i, ${k})`;
const SIGN = (k: number) => `(${R(k)} % 2 * 2 - 1)`;

export const EDGES: Record<TypeName, string[]> = {
  int2: ['-32768', '32767', '0', '-1', '1'].map((v) => `${q(v)}::int2`),
  int4: ['-2147483648', '2147483647', '0', '-1', '1', '1234567890'].map((v) => `${q(v)}::int4`),
  int8b: ['-9223372036854775808', '9223372036854775807', '0', '-1', '9007199254740992', '-9007199254740993', '9007199254740991', '1000000000000000000', '999999999999999', '1000000000000000'].map((v) => `${q(v)}::int8`),
  int8n: ['-9007199254740991', '9007199254740991', '0', '-1', '1', '999999999999999', '1000000000000000', '-1000000000000000', '4294967296', '-4294967297'].map((v) => `${q(v)}::int8`),
  float8: ['0', q('-0'), q('NaN'), q('Infinity'), q('-Infinity'), q('5e-324'), q('1.7976931348623157e308'), '0.1', q('1e22'), '123456789.123456789', q('-2.2250738585072014e-308')].map((v) => `${v}::float8`),
  numeric: ['0', '0.00', '-0.5', q('NaN'), q('Infinity'), q('-Infinity'), '1.500', '123456789012345678901234567890.123456789', '0.0000123', '10000', '100000000', '0.1', '-999999999999.999999', '0.00000000000000000001', '99999999.99999999'].map((v) => `${v}::numeric`),
  bool: ['true', 'false'].map((v) => `${v}::bool`),
  text: [q(''), q('a'), q('hello'), q('é'), q('日本語'), `repeat('x', 200)`, `chr(65279) || 'bom'`, `chr(128512)`, q('back\\slash and "quote"'), `repeat('é', 70)`].map((v) => `${v}::text`),
  timestamptz: ['0001-01-01 00:00:00+00', '9999-12-31 23:59:59.999999+00', '2000-01-01 00:00:00+00', '1970-01-01 00:00:00+00', '1969-12-31 23:59:59.999999+00', '2024-02-29 12:34:56.789+00', '2000-01-01 00:00:00.000001+00', '1999-12-31 23:59:59.999999+00', '1600-02-29 01:02:03.5+00', '0099-12-31 23:59:59+00', '2100-03-01 00:00:00.12+00'].map((v) => `${q(v)}::timestamptz`),
  date: ['0001-01-01', '9999-12-31', '2000-01-01', '1970-01-01', '1969-12-31', '2024-02-29', '1900-02-28', '0099-12-31', '2000-02-29'].map((v) => `${q(v)}::date`),
  uuid: ['00000000-0000-0000-0000-000000000000', 'ffffffff-ffff-ffff-ffff-ffffffffffff', '123e4567-e89b-12d3-a456-426614174000'].map((v) => `${q(v)}::uuid`),
  bytea: [q('\\x'), q('\\x00'), q('\\xff'), q('\\x00ff00ff'), `('\\x' || repeat('deadbeef', 20))`, `decode(repeat('0123456789abcdef', 4), 'hex')`].map((v) => `${v}::bytea`),
  jsonb: ['{}', '[]', 'null', '1', '"x"', '{"a":[1,2,{"b":null}],"c":"é"}', 'true', '[1.5,2e3,-0.25]', '{"k":{"k":{"k":[]}}}'].map((v) => `${q(v)}::jsonb`),
};

/** Random-looking value for column k of row i (the bench rows). */
export function genExpr(t: TypeName, k: number, cellType: boolean): string {
  switch (t) {
    case 'int2': return `((${R(k)} % 65536) - 32768)::int2`;
    case 'int4': return `(${SIGN(k)} * (${R(k)} / 16 % (10 ^ (1 + (${R(k)} / 4 % 9)))::bigint))::int4`;
    case 'int8b':
    case 'int8n': return `(${SIGN(k)} * (${R(k)} / 16 % (10::numeric ^ (1 + (${R(k)} / 4 % 15)))::bigint))::int8`;
    case 'float8': return `(${SIGN(k)} * (${R(k)} / 16 % 1000000000) / (10 ^ (${R(k)} / 4 % 9))::float8)::float8`;
    case 'numeric': return `round(${SIGN(k)} * (${R(k)} / 16 % 100000000000)::numeric / 1000000, (${R(k)} / 4 % 7)::int)`;
    case 'bool': return `(${R(k)} % 2 = 0)`;
    case 'text': {
      const s = `substr(CASE WHEN ${R(k)} % 10 = 0 THEN 'héllo wörld 日本語 ' ELSE '' END || md5(i::text || ${k}) || md5(i::text || 'b' || ${k}), 1, 3 + (${R(k)} % 30)::int)`;
      return cellType && k >= 2 ? `${s}::varchar(64)` : `${s}::text`;
    }
    case 'timestamptz': { const ts = `(timestamptz '1970-01-01 00:00:00+00' + (${R(k)} % 4102444800000000) * interval '1 microsecond')`; return `(CASE WHEN ${R(k)} % 4 = 0 THEN date_trunc('second', ${ts}) ELSE ${ts} END)`; }
    case 'date': return `(date '1900-01-01' + (${R(k)} % 73000)::int)`;
    case 'uuid': return `md5(i::text || ':u:' || ${k})::uuid`;
    case 'bytea': return `decode(substr(md5(i::text || ${k}) || md5(i::text || 'x' || ${k}) || md5(i::text || 'y' || ${k}), 1, 2 * (${R(k)} % 48)::int), 'hex')`;
    case 'jsonb': return `jsonb_build_object('id', i, 'n', substr(md5(i::text || ${k}), 1, 8), 'f', ${R(k)} % 2 = 0, 'v', jsonb_build_array(${R(k)} % 100, ${R(k)} % 7))`;
  }
}
/** Canonical text of a stored value, computed by the server from its own representation (not through any decoder under test). */
export function refExpr(t: TypeName, x: string): string {
  switch (t) {
    case 'float8': return `encode(float8send(${x}), 'hex')`;
    case 'text': return `encode(convert_to(${x}, 'UTF8'), 'hex')`;
    case 'timestamptz': return `floor(extract(epoch from ${x}) * 1000)::bigint::text`;
    case 'date': return `(${x} - date '1970-01-01')::text`;
    case 'bytea': return `encode(${x}, 'hex')`;
    default: return `${x}::text`;
  }
}
export const SQL_TYPE: Record<TypeName, string> = { int2: 'int2', int4: 'int4', int8b: 'int8', int8n: 'int8', float8: 'float8', numeric: 'numeric', bool: 'bool', text: 'text', timestamptz: 'timestamptz', date: 'date', uuid: 'uuid', bytea: 'bytea', jsonb: 'jsonb' };

/** CREATE TABLE ... AS for one cell: edge rows first (every edge value rotated through the columns, then one NULL per column, then all NULL), then BENCH_ROWS generated rows. */
export function tableSql(cellId: string, types: TypeName[]): { sql: string; nonBench: number } {
  const cellType = cellId.startsWith('T-');
  const m = types.length;
  const nEdge = Math.max(...types.map((t) => EDGES[t].length));
  const rows: string[] = [];
  let i = 0;
  for (let j = 0; j < nEdge; j++) rows.push(`(${++i}, ${types.map((t, k) => EDGES[t][(j + k) % EDGES[t].length]).join(', ')})`);
  for (let nk = 0; nk <= m; nk++) rows.push(`(${++i}, ${types.map((t, k) => (nk === k || nk === m ? `NULL::${SQL_TYPE[t]}` : EDGES[t][k % EDGES[t].length])).join(', ')})`);
  const cols = types.map((_, k) => `c${k}`);
  const gen = types.map((t, k) => { const g = genExpr(t, k, cellType); return k % 2 === 1 ? `CASE WHEN ${R(k)} % 8 = 0 THEN NULL ELSE ${g} END` : g; });
  const sql = `create table fs09.${cellId.toLowerCase().replace('-', '_')} as select * from (values ${rows.join(',\n')}) as e(i, ${cols.join(', ')})
union all select i, ${gen.join(', ')} from generate_series(${i + 1}, ${i + BENCH_ROWS}) as i;`;
  return { sql, nonBench: i };
}
export const tableName = (cellId: string) => `fs09.${cellId.toLowerCase().replace('-', '_')}`;
