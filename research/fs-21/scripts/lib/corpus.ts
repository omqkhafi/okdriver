// The value corpus, built inside the server, and the SQL reference. Literals are ISO with explicit offsets, so the
// session settings at load time do not change what is stored (the loader runs under defaults anyway).
import { TYPES, type TypeName } from './codec.ts';

const lit = (xs: string[], type: string) => xs.map((x, i) => `(${i}, '${x}'::${type})`).join(', ');
const DATES = ['2000-01-01', '1999-12-31', '2024-02-29', '2024-03-05', '2024-12-11', '0001-01-01', '0001-12-31 BC', '0044-03-15 BC', '4713-01-01 BC', '5874897-12-31', '10000-01-01', '1900-02-28', 'infinity', '-infinity'];
const STAMPS = ['2000-01-01 00:00:00', '1999-12-31 23:59:59.999999', '2024-03-05 04:05:06.000001', '2024-12-11 13:14:15.5', '0001-01-01 00:00:00', '0001-12-31 23:59:59.999999 BC', '0044-03-15 12:00:00 BC', '4713-01-01 00:00:00 BC', '294276-12-31 23:59:59.999999', '1970-01-01 00:00:00.123', 'infinity', '-infinity'];
const STAMPTZ = ['2000-01-01 00:00:00+00', '1999-12-31 23:59:59.999999+00', '2024-03-05 04:05:06.000001+03', '2024-12-11 13:14:15.5-05', '2024-03-10 06:59:59.999999+00', '2024-03-10 07:00:00+00', '2024-11-03 05:30:00+00', '2024-11-03 06:30:00+00', '0001-01-01 00:00:00+00', '0001-12-31 23:59:59.999999+00 BC', '0044-03-15 12:00:00+00 BC', '4713-01-01 00:00:00+00 BC', '294276-12-31 23:59:59.999999+00', '1900-01-01 00:00:00+00', 'infinity', '-infinity'];
const TIMETZ = ['00:00:00+00', '24:00:00+00', '23:59:59.999999+00', '12:00:00+05:45', '12:00:00-03:30', '00:00:00+15:59', '23:59:59-15:59', '12:34:56.000001+05:45:30', '01:02:03-00:00:01', '04:05:06+14'];
const INTERVALS = ['0', '00:00:00.000001', '-00:00:00.000001', '1 year', '-1 year', '1 mon', '1 day', '-1 day', '01:00:00', '-01:00:00', '04:05:06.7', '1 year 2 mons 3 days 04:05:06.7', '-1 year -2 mons -3 days -04:05:06.7', '-1 year 2 mons -3 days 04:05:06.7', '1 mon -1 day', '1 day -00:00:01', '-1 day +02:03:04', '1 year -1 mon', '2 mons -3 days', '100 years', '178000000 years', '-178000000 years', '2147483647 days', '-2147483647 days', '2000000000:00:00', '-2000000000:00:00', '1000 days 100:00:00'];
const INTERVAL_INF = ['infinity', '-infinity']; // PostgreSQL 17 and later
const BYTEA = [`''::bytea`, `'\\x00'::bytea`, `'\\x5c78'::bytea`, `'\\x5c5c303030'::bytea`, `'\\x27227f80ff'::bytea`,
  `(select decode(string_agg(lpad(to_hex(g), 2, '0'), '' order by g), 'hex') from generate_series(0, 255) g)`,
  `(select decode(string_agg(md5(g::text), '' order by g), 'hex') from generate_series(1, 12500) g)`]; // 200,000 bytes

export const setupSql = (major: number): string[] => {
  const out = ['DROP SCHEMA IF EXISTS fs21 CASCADE', 'CREATE SCHEMA fs21'];
  const add = (t: TypeName, rows: string) => out.push(`CREATE TABLE fs21.c_${t}(id int primary key, v ${t === 'timetz' ? 'timetz' : t})`, `INSERT INTO fs21.c_${t} VALUES ${rows}`);
  add('date', lit(DATES, 'date'));
  add('timestamp', lit(STAMPS, 'timestamp'));
  add('timestamptz', lit(STAMPTZ, 'timestamptz'));
  add('interval', lit(major >= 17 ? [...INTERVALS, ...INTERVAL_INF] : INTERVALS, 'interval'));
  add('timetz', lit(TIMETZ, 'timetz'));
  add('bytea', BYTEA.map((e, i) => `(${i}, ${e})`).join(', '));
  return out;
};

export const corpusSql = (t: TypeName): string => `select v from fs21.c_${t} order by id`;

const inf = (t: string, rest: string) => `case when v = 'infinity'::${t} then 'inf' when v = '-infinity'::${t} then '-inf' else ${rest} end`;
const tod = `(extract(hour from v) * 3600000000 + extract(minute from v) * 60000000 + extract(microseconds from v))`;
// Whole days from 2000-01-01 plus the time of day, in integers. extract(epoch ...) is not used: the first pg19 run
// showed that it rounds the last microsecond of year 294276.
const micros = (ts: string) => `trim_scale((${ts}::date - date '2000-01-01')::numeric * 86400000000 + extract(hour from ${ts}) * 3600000000 + extract(minute from ${ts}) * 60000000 + extract(microseconds from ${ts}))::text`;
export const referenceSql = (t: TypeName, major: number): string => {
  const expr: Record<TypeName, string> = {
    date: inf('date', `(v - date '2000-01-01')::text`),
    timestamp: inf('timestamp', micros('v')),
    timestamptz: inf('timestamptz', micros(`(v at time zone 'UTC')`)),
    timetz: `trim_scale(${tod})::text || ',' || extract(timezone from v)::int::text`,
    interval: (() => {
      const parts = `(extract(year from v) * 12 + extract(month from v))::bigint::text || ',' || extract(day from v)::bigint::text || ',' || trim_scale(${tod})::text`;
      return major >= 17 ? inf('interval', parts) : parts;
    })(),
    bytea: `encode(v, 'hex')`,
  };
  return `select ${expr[t]} from fs21.c_${t} order by id`;
};
export const ALL_TYPES = TYPES;
