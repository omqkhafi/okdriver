// The session settings under study. One SET per setting, applied mid-connection.
import type { Family } from './corpus.ts';

export interface Profile { id: string; sql: (f: Family) => string[] }
const set = (name: string, v: string) => `SET ${name} = ${v}`;
const tz = (v: string) => set('time_zone', `'${v}'`);
const mode = (v: string) => set('sql_mode', `'${v}'`);
const csr = (v: string) => set('character_set_results', v);
const coll = (v: string) => set('collation_connection', `'${v}'`);
const div = (v: number) => set('div_precision_increment', String(v));
const frac = (f: Family) => mode(f === 'mysql' ? 'TIME_TRUNCATE_FRACTIONAL' : 'TIME_ROUND_FRACTIONAL');
const one = (id: string, s: string): Profile => ({ id, sql: () => [s] });

export const profiles: Profile[] = [
  { id: 'default', sql: () => [] },
  one('tz+03', tz('+03:00')),
  one('tz-ny', tz('America/New_York')),
  one('mode-empty', mode('')),
  one('mode-pad-char', mode('PAD_CHAR_TO_FULL_LENGTH')),
  one('mode-no-zero', mode('STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE')),
  { id: 'mode-fraction', sql: (f) => [frac(f)] },
  one('mode-ansi', mode('ANSI')),
  one('csr-latin1', csr("'latin1'")),
  one('csr-null', csr('NULL')),
  one('csr-binary', csr("'binary'")),
  one('csr-utf16', csr("'utf16'")),
  one('coll-utf8mb4-bin', coll('utf8mb4_bin')),
  one('coll-latin1', coll('latin1_swedish_ci')),
  one('div0', div(0)),
  one('div30', div(30)),
  { id: 'mix1', sql: () => [tz('+03:00'), mode('PAD_CHAR_TO_FULL_LENGTH'), csr("'latin1'"), div(30)] },
  { id: 'mix2', sql: (f) => [tz('America/New_York'), frac(f), csr('NULL'), coll('latin1_swedish_ci')] },
];
