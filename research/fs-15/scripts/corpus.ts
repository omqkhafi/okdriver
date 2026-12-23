// The statement set. Frozen with rules.json before the recorded runs.
import type { Limit } from './lib/canon.ts';

export type Engine = 'postgres' | 'mysql' | 'mariadb' | 'sqlite';
export interface Statement {
  id: string;
  sql: string;
  /** DDL and DML run on the same session before `sql`. Must be safe to run again. */
  setup?: string[];
  /** rows: a result set. write: the affected-row count. error: the vendor code. */
  kind: 'rows' | 'write' | 'error';
  limits?: Limit[];
}
const rows = (id: string, sql: string, extra: Partial<Statement> = {}): Statement => ({ id, sql, kind: 'rows', ...extra });
const write = (id: string, sql: string, setup: string[]): Statement => ({ id, sql, setup, kind: 'write' });
const error = (id: string, sql: string, setup?: string[]): Statement => ({ id, sql, setup, kind: 'error' });

const all256 = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0')).join('');
const series = (n: number) => `with recursive s(i) as (select 1 union all select i + 1 from s where i < ${n}) `;

// ---------------------------------------------------------------------------------------------------- PostgreSQL
const pgT = ['drop table if exists pg_temp.t', 'create temp table t(a int primary key, b text)', `insert into t values (1,'x'),(2,'y'),(3,'z')`];
const postgres: Statement[] = [
  rows('int2', `select '-32768'::int2 a, 32767::int2 b, 0::int2 c`),
  rows('int4', `select '-2147483648'::int4 a, 2147483647 b, -1 c`),
  rows('int8', `select '-9223372036854775808'::int8 a, 9223372036854775807::int8 b, 9007199254740993::int8 c`),
  rows('numeric', `select 12345678901234567890.123456789::numeric a, 'NaN'::numeric b, -0.000100::numeric c, 1.5::numeric(10,3) d`),
  rows('float4', `select 0.1::float4 a, 'NaN'::float4 b, 'Infinity'::float4 c, '-0'::float4 d, 3.4028235e38::float4 e`),
  rows('float8', `select 0.1::float8 + 0.2 a, 'NaN'::float8 b, '-Infinity'::float8 c, '-0'::float8 d, 1.7976931348623157e308::float8 e`),
  rows('bool', `select true a, false b, null::bool c`),
  rows('text-unicode', `select 'héllo' a, '€ 漢字' b, '😀👨‍👩‍👧' c, 'e' || chr(769) d`),
  rows('text-edges', `select '' a, 'NULL' b, ' padded ' c, E'a\\nb\\tc\\rd' d, E'back\\\\slash "q" ''s''' e, chr(1) || chr(31) || chr(127) f`),
  rows('nulls', `select null::int a, 1 b, null::text c, '' d, null::bytea e`),
  rows('bytea-all', `select decode('${all256}','hex') a, ''::bytea b, '\\x00'::bytea c`),
  rows('date-time', `select '2024-02-29'::date a, '23:59:59.999999'::time b, '00:00:00.000001+05:45'::timetz c, '2024-01-02 03:04:05.123456'::timestamp d, '2024-01-02 03:04:05.5+03'::timestamptz e`),
  rows('date-extremes', `select 'infinity'::date a, '-infinity'::timestamptz b, '0044-03-15 BC'::date c, '294276-12-31 23:59:59.999999'::timestamp d`),
  rows('interval', `select '1 year 2 mons 3 days 04:05:06.000007'::interval a, '-1 mon +1 day -00:00:00.000001'::interval b, '0'::interval c`),
  rows('json', `select '{"b":1,  "a":[null,"é"]}'::json a, '{"b":1,  "a":[null,"é"]}'::jsonb b, 'null'::jsonb c`),
  rows('uuid-inet', `select '123e4567-e89b-12d3-a456-426614174000'::uuid a, '192.168.0.1/24'::inet b, '2001:db8::1'::inet c`),
  rows('arrays', `select array[1,null,3] a, array['x,y','"q"',null,''] b, '{{1,2},{3,4}}'::int[] c, array[]::int[] d`),
  rows('range-record', `select '[1,5)'::int4range a, 'empty'::int4range b, row(1,'a b',null) c`),
  rows('char-types', `select 'ab'::char(4) a, 'ab'::varchar(4) b, 'x'::name c, 'B'::"char" d`),
  rows('large-text', `select repeat('abcdefgh€', 12000) a`),
  rows('wide', `select ${Array.from({ length: 60 }, (_, i) => `${i} as c${i}`).join(', ')}`),
  rows('duplicate-names', `select 1 a, 2 a, 3 a`),
  rows('many-rows', `select i, i * 7 as j, md5(i::text) h from generate_series(1,1000) i order by i`),
  rows('null-pattern', `select case when i % 2 = 0 then i end a, case when i % 3 = 0 then '' end b from generate_series(1,30) i order by i`),
  rows('empty-result', `select 1 a, 'x'::text b where false`),
  write('insert-count', `insert into t values (4,'d'),(5,'e')`, pgT),
  write('update-count', `update t set b = 'q' where a > 1`, pgT),
  write('delete-none', `delete from t where a > 100`, pgT),
  rows('returning', `insert into t values (9,'n') returning a, b`, { setup: pgT }),
  error('undefined-table', 'select * from fs15_missing'),
  error('syntax', 'selec 1'),
  error('division-by-zero', 'select 1/0'),
  error('unique-violation', `insert into t values (1,'dup')`, pgT),
  error('bad-cast', `select 'x'::int4`),
];

// ---------------------------------------------------------------------------------------------- MySQL, MariaDB
const myT = ['drop temporary table if exists t', 'create temporary table t(a int primary key, b varchar(20))', `insert into t values (1,'x'),(2,'y'),(3,'z')`];
const myTypes = [
  'drop temporary table if exists ty',
  `create temporary table ty(ti tinyint, tu tinyint unsigned, si smallint, mi mediumint, ii int, iu int unsigned, bi bigint, bu bigint unsigned,
    d decimal(65,30), f float, db double, dt date, dtm datetime(6), ts timestamp(6) null, tm time(6), y year,
    bt bit(10), en enum('a','b'), st set('x','y','z'), c char(4), vc varchar(10), tx text, bn binary(4), vb varbinary(8), bl blob, js json, bo boolean)`,
  `insert into ty values (-128,255,-32768,-8388608,-2147483648,4294967295,-9223372036854775808,18446744073709551615,
    -12345678901234567890123456789012345.123456789012345678901234567890, 0.1, 0.30000000000000004,
    '2024-02-29','2024-01-02 03:04:05.000001','2024-01-02 03:04:05.5','-838:59:59.000000',2024,
    b'1000000001','b','x,z','ab','ab ','é😀',x'00ff',x'000a09',x'5c2700','{"b":1,"a":[null,"é"]}',true)`,
  `insert into ty (ti) values (null)`,
];
const mysqlCommon: Statement[] = [
  rows('int-literals', `select -9223372036854775808 a, 18446744073709551615 b, 9007199254740993 c, 1 d`),
  rows('all-types', `select * from ty order by ii is null, ii`, { setup: myTypes }),
  rows('numeric', `select cast('12345678901234567890.123456789' as decimal(40,10)) a, -0.000100 b, 0.1 + 0.2 c`),
  rows('float-expr', `select 1e0 / 3 a, -0e0 b, 1.7976931348623157e308 c, cast(0.1 as float) d`),
  rows('text-unicode', `select 'héllo' a, '€ 漢字' b, '😀👨‍👩‍👧' c`),
  rows('text-edges', `select '' a, 'NULL' b, ' padded ' c, 'a\\nb\\tc\\rd' d, 'back\\\\slash "q" ''s''' e, 'nul\\0byte' f, '<a>&amp;</a>' g`),
  rows('nulls', `select null a, 1 b, cast(null as char) c, '' d, cast(null as binary) e`),
  rows('binary-all', `select x'${all256}' a, x'' b, x'00' c`),
  rows('date-time', `select cast('2024-02-29' as date) a, cast('-01:02:03.000004' as time(6)) b, cast('9999-12-31 23:59:59.999999' as datetime(6)) c`),
  rows('large-text', `select repeat('abcdefgh€', 12000) a`),
  rows('wide', `select ${Array.from({ length: 60 }, (_, i) => `${i} as c${i}`).join(', ')}`),
  rows('duplicate-names', `select 1 a, 2 a, 3 a`),
  rows('many-rows', `${series(1000)} select i, i * 7 as j, md5(i) h from s order by i`),
  rows('null-pattern', `${series(30)} select case when i % 2 = 0 then i end a, case when i % 3 = 0 then '' end b from s order by i`),
  rows('empty-result', `select 1 a, 'x' b from dual where false`),
  write('insert-count', `insert into t values (4,'d'),(5,'e')`, myT),
  write('update-count', `update t set b = 'q' where a > 1`, myT),
  write('delete-none', `delete from t where a > 100`, myT),
  error('undefined-table', 'select * from fs15_missing'),
  error('syntax', 'selec 1'),
  error('unknown-column', 'select nope from (select 1 a) s'),
  error('unique-violation', `insert into t values (1,'dup')`, myT),
  error('out-of-range', `insert into t values (99999999999,'big')`, myT),
];
const mariadbOnly: Statement[] = [
  rows('uuid-inet', `select cast('123e4567-e89b-12d3-a456-426614174000' as uuid) a, cast('2001:db8::1' as inet6) b, cast('10.0.0.1' as inet4) c`),
  rows('returning', `insert into t values (9,'n') returning a, b`, { setup: myT }),
];

// -------------------------------------------------------------------------------------------------------- SQLite
const slT = ['create table t(a integer primary key, b text)', `insert into t values (1,'x'),(2,'y'),(3,'z')`];
const sqlite: Statement[] = [
  rows('int', `select -9223372036854775808 a, 9223372036854775807 b, 9007199254740993 c, 0 d`),
  rows('real', `select 0.1 + 0.2 a, 1.7976931348623157e308 b, 9e999 c, -9e999 d, 5e-324 e, 1.0 f`),
  rows('real-negative-zero', `select -0.0 a, 0.0 b`, { limits: [{ oracle: 'sqlite3-cli', column: 0, reason: '.mode quote prints -0.0 as 0.0 (the sign is lost)' }] }),
  rows('text-unicode', `select 'héllo' a, '€ 漢字' b, '😀👨‍👩‍👧' c`),
  rows('text-edges', `select '' a, 'NULL' b, ' padded ' c, 'a' || char(10) || 'b' || char(9) || char(13) d, 'back\\slash "q" ''s''' e, ',' f`),
  // Only bun:sqlite returns this value whole, so no pair can check it: the cell is uncheckable, not passed.
  rows('text-nul', `select 'a' || char(0) || 'b' a`, { limits: [
    { oracle: 'sqlite3-cli', column: 0, reason: 'the CLI ends a text value at its first NUL' },
    { oracle: 'node:sqlite', column: 0, reason: 'node:sqlite ends a text value at its first NUL' },
  ] }),
  rows('text-nul-server-side', `select hex('a' || char(0) || 'b') a, length(cast('a' || char(0) || 'b' as blob)) b`),
  rows('blob-all', `select x'${all256}' a, x'' b, x'00' c, zeroblob(3) d`),
  rows('nulls', `select null a, 1 b, '' c, x'' d`),
  rows('mixed-column', `select v from (select 1 k, 1 v union all select 2, 'one' union all select 3, 1.5 union all select 4, x'01' union all select 5, null) order by k`),
  rows('affinity', `select * from a`, { setup: ['create table a(i integer, r real, t text, n numeric, b blob)', `insert into a values ('5', 5, 5, '5.0', '5')`] }),
  rows('json-date', `select json_extract('{"a":[1,2.5,"é"]}', '$.a') a, datetime('2024-01-02 03:04:05') b, julianday('2024-01-01') c`),
  rows('large-text', `select replace(hex(zeroblob(50000)), '0', 'a') a`),
  rows('wide', `select ${Array.from({ length: 60 }, (_, i) => `${i} as c${i}`).join(', ')}`),
  rows('duplicate-names', `select 1 a, 2 a, 3 a`),
  rows('many-rows', `${series(1000)} select i, i * 7 as j, printf('%08x', i) h from s order by i`),
  rows('null-pattern', `${series(30)} select case when i % 2 = 0 then i end a, case when i % 3 = 0 then '' end b from s order by i`),
  rows('empty-result', `select 1 a, 'x' b where 0`, { limits: [{ oracle: 'sqlite3-cli', column: -1, reason: 'the CLI prints no header for an empty result' }] }),
  write('insert-count', `insert into t values (4,'d'),(5,'e')`, slT),
  write('update-count', `update t set b = 'q' where a > 1`, slT),
  write('delete-none', `delete from t where a > 100`, slT),
  rows('returning', `insert into t values (9,'n') returning a, b`, { setup: slT }),
  error('undefined-table', 'select * from fs15_missing'),
  error('syntax', 'selec 1'),
  error('unique-violation', `insert into t values (1,'dup')`, slT),
  error('not-null', `insert into n values (null)`, ['create table n(a not null)']),
];

export const CORPUS: Record<Engine, Statement[]> = {
  postgres,
  mysql: mysqlCommon,
  mariadb: [...mysqlCommon, ...mariadbOnly],
  sqlite,
};
