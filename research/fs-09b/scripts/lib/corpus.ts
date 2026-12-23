// Cases: a column type, the values put in it (SQL literals, edge values first) and the SQL that computes the
// reference of each value on the server. No decoder under test takes part in a reference.

export type Family = 'mysql' | 'mariadb';
export type RefKind = 'text' | 'year' | 'float' | 'bit' | 'str' | 'date' | 'datetime' | 'timestamp' | 'time';
export interface Case { id: string; ddl: string; ref: RefKind; values: string[]; only?: Family }

const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
const hexLit = (h: string) => `X'${h}'`;
const allBytes = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0')).join('');

const dates = ['1000-01-01', '1970-01-01', '2000-02-29', '2024-12-31', '9999-12-31', '0000-00-00', '2024-00-15', '2024-06-00', '0001-01-01'];
const dts = ['1000-01-01 00:00:00', '1970-01-01 00:00:00', '2000-02-29 23:59:59.999999', '2024-03-10 02:30:00.5', '2024-11-03 01:30:00', '9999-12-31 23:59:59.999999', '0000-00-00 00:00:00', '2024-00-15 12:00:00.000001', '2024-06-15 12:34:56.100000'];
// stored as UTC (the insert session has time_zone '+00:00'); the pair 05:30/06:30 is one New York wall time twice
const tss = ['1970-01-01 00:00:01', '2001-09-09 01:46:40.000001', '2024-03-10 07:30:00', '2024-11-03 05:30:00', '2024-11-03 06:30:00', '2024-06-15 12:34:56.123456', '2038-01-19 03:14:07.999999', '0000-00-00 00:00:00'];
const times = ['00:00:00', '23:59:59.999999', '-838:59:59', '838:59:59', '-00:00:00.5', '100:00:00.000001', '-12:30:00', '01:02:03.400000'];

export const CASES: Case[] = [
  { id: 'tinyint', ddl: 'TINYINT', ref: 'text', values: ['-128', '-1', '0', '1', '127'] },
  { id: 'tinyint_u', ddl: 'TINYINT UNSIGNED', ref: 'text', values: ['0', '128', '255'] },
  { id: 'smallint', ddl: 'SMALLINT', ref: 'text', values: ['-32768', '0', '32767'] },
  { id: 'smallint_u', ddl: 'SMALLINT UNSIGNED', ref: 'text', values: ['0', '65535'] },
  { id: 'mediumint', ddl: 'MEDIUMINT', ref: 'text', values: ['-8388608', '0', '8388607'] },
  { id: 'mediumint_u', ddl: 'MEDIUMINT UNSIGNED', ref: 'text', values: ['0', '16777215'] },
  { id: 'int', ddl: 'INT', ref: 'text', values: ['-2147483648', '0', '2147483647'] },
  { id: 'int_u', ddl: 'INT UNSIGNED', ref: 'text', values: ['0', '2147483648', '4294967295'] },
  { id: 'bigint', ddl: 'BIGINT', ref: 'text', values: ['-9223372036854775808', '-9007199254740993', '-1', '0', '9007199254740993', '9223372036854775807'] },
  { id: 'bigint_u', ddl: 'BIGINT UNSIGNED', ref: 'text', values: ['0', '9007199254740993', '9223372036854775808', '18446744073709551615'] },
  { id: 'float', ddl: 'FLOAT', ref: 'float', values: ['16777216', '16777215', '3.14159274', '123456792', '0.1', '-0.000001234567', '1.17549435e-38', '3.402823e38', '0', '1234567', '-2.5'] },
  { id: 'double', ddl: 'DOUBLE', ref: 'float', values: ['0.1', '0.30000000000000004', '1.7976931348623157e308', '2.2250738585072014e-308', '123456789012345678', '-3.141592653589793', '1e15', '1e16', '0', '100'] },
  { id: 'decimal', ddl: 'DECIMAL(65,30)', ref: 'text', values: ['0', '1.5', '-0.000000000000000000000000000001', '99999999999999999999999999999999999.999999999999999999999999999999', '-123456789012345678901234567890.123'] },
  { id: 'bit1', ddl: 'BIT(1)', ref: 'bit', values: ["b'0'", "b'1'"] },
  { id: 'bit64', ddl: 'BIT(64)', ref: 'bit', values: ["b'0'", "b'1'", '18446744073709551615', '256', '72623859790382856'] },
  { id: 'year', ddl: 'YEAR', ref: 'year', values: ['1901', '2000', '2024', '2155', '0'] },
  { id: 'date', ddl: 'DATE', ref: 'date', values: dates.map(q) },
  { id: 'datetime6', ddl: 'DATETIME(6)', ref: 'datetime', values: dts.map(q) },
  { id: 'datetime0', ddl: 'DATETIME', ref: 'datetime', values: ['1970-01-01 00:00:00', '2024-06-15 12:34:56', '0000-00-00 00:00:00'].map(q) },
  { id: 'datetime3', ddl: 'DATETIME(3)', ref: 'datetime', values: ['2024-06-15 12:34:56.123', '2024-06-15 12:34:56'].map(q) },
  { id: 'timestamp6', ddl: 'TIMESTAMP(6) NULL', ref: 'timestamp', values: tss.map(q) },
  { id: 'timestamp0', ddl: 'TIMESTAMP NULL', ref: 'timestamp', values: ['1970-01-01 00:00:01', '2024-11-03 05:30:00', '2038-01-19 03:14:07'].map(q) },
  { id: 'time6', ddl: 'TIME(6)', ref: 'time', values: times.map(q) },
  { id: 'time0', ddl: 'TIME', ref: 'time', values: ['00:00:00', '-838:59:59', '838:59:59', '12:34:56'].map(q) },
  { id: 'char8', ddl: 'CHAR(8) CHARACTER SET utf8mb4', ref: 'str', values: ['ab', 'a ', '', ' lead', 'é😀', 'tab\t'].map(q) },
  { id: 'varchar', ddl: 'VARCHAR(64) CHARACTER SET utf8mb4', ref: 'str', values: ['', 'ascii', 'trail   ', 'é 中 😀', 'مرحبا', 'q\'uote\\back', 'Ω≈ç√'].map(q) },
  { id: 'varchar_latin1', ddl: 'VARCHAR(16) CHARACTER SET latin1', ref: 'str', values: ['abc', 'é ñ ÿ', '€ ™'].map(q) },
  { id: 'text', ddl: 'TEXT CHARACTER SET utf8mb4', ref: 'str', values: [q('é'.repeat(5000)), q('x')] },
  { id: 'binary8', ddl: 'BINARY(8)', ref: 'str', values: [hexLit(''), hexLit('ff00'), hexLit('0102030405060708')] },
  { id: 'varbinary', ddl: 'VARBINARY(512)', ref: 'str', values: [hexLit(''), hexLit('00'), hexLit('20202000'), hexLit(allBytes)] },
  { id: 'blob', ddl: 'BLOB', ref: 'str', values: [hexLit(''), hexLit(allBytes), hexLit('e282acff')] },
  { id: 'enum', ddl: "ENUM('a','é','中 ') CHARACTER SET utf8mb4", ref: 'str', values: ["'a'", "'é'", "'中'"] },
  { id: 'set', ddl: "SET('a','é','z') CHARACTER SET utf8mb4", ref: 'str', values: ["''", "'a,é'", "'é,z,a'"] },
  { id: 'json', ddl: 'JSON', ref: 'str', values: ['{"a":1.0,"big":9007199254740993,"u":"é 😀","z":[null,true,1e400]}'.replace(',1e400', ',1e30'), '[]', 'null', '"s"', '{"b":2,"a":1}', '{"k":"中文 only"}'].map(q) },
  { id: 'uuid', ddl: 'UUID', ref: 'str', values: ['00000000-0000-0000-0000-000000000000', '123e4567-e89b-12d3-a456-426614174000'].map(q), only: 'mariadb' },
  { id: 'inet6', ddl: 'INET6', ref: 'str', values: ['::1', '2001:db8::ff', '::ffff:192.0.2.1'].map(q), only: 'mariadb' },
];

export const casesFor = (f: Family): Case[] => CASES.filter((c) => !c.only || c.only === f);

/** SQL that yields the reference of column c. Run only on the reference session (fixed settings). */
export function refExpr(k: RefKind): string {
  switch (k) {
    case 'text': return 'CAST(c AS CHAR)';
    case 'year': return 'CAST(c + 0 AS CHAR)';
    case 'float': return 'CAST(c + 0e0 AS CHAR)';
    case 'bit': return 'CAST(c + 0 AS CHAR)';
    case 'str': return 'HEX(CONVERT(CAST(c AS CHAR) USING utf8mb4))'; // binary types: see refExprFor
    case 'date': return "CONCAT_WS(',', YEAR(c), MONTH(c), DAYOFMONTH(c))";
    case 'datetime': return "CONCAT_WS(',', YEAR(c), MONTH(c), DAYOFMONTH(c), HOUR(c), MINUTE(c), SECOND(c), MICROSECOND(c))";
    case 'timestamp': return "IF(YEAR(c) = 0, 'zero', CAST(UNIX_TIMESTAMP(c) AS CHAR))";
    case 'time': return "CONCAT_WS(',', IF(c < CAST('00:00:00' AS TIME(6)), '-', '+'), HOUR(c), MINUTE(c), SECOND(c), MICROSECOND(c))";
  }
}
const BINARY_CASES = new Set(['binary8', 'varbinary', 'blob']);
export const refExprFor = (c: Case): string => `IF(c IS NULL, NULL, ${BINARY_CASES.has(c.id) ? 'HEX(c)' : refExpr(c.ref)})`;
