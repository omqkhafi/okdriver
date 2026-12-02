// Case catalogue and generators: statement templates, value generators per type and character set, benign canonical literals.
// Everything here is a plain function of a seeded Rng, so the same cell gets the same cases on every server.
import { StrBytes, Dbl } from '../wire/shared/connection.ts';
import type { Param as WireParam } from '../wire/shared/connection.ts';
import { CHARSETS, type Charset } from '../interp/charset.ts';
import type { ModeFlags, Param } from '../interp/core.ts';
import type { Rng } from './lib.ts';

export type Kind = 'text' | 'bytes' | 'int' | 'uint' | 'decimal' | 'float' | 'date' | 'time' | 'datetime' | 'json' | 'bool' | 'null';
export interface V { kind: Kind; raw: unknown }

const A = (s: string) => Uint8Array.from(Buffer.from(s, 'latin1'));
const U = (s: string) => Uint8Array.from(Buffer.from(s, 'utf8'));
const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((x) => [...x]));

// ---------------------------------------------------------------------------------------------------- templates
export interface Template {
  id: string;
  /** Text between the placeholders: template = parts.join('?'). Canonical statements are built from the parts, not from the scanner. */
  parts: string[];
  slots: Kind[][];
  /** The table whose rows are compared after the statement (null: compare result rows). */
  table: string | null;
  insert: boolean;
  valid(f: ModeFlags): boolean;
}
const ANY: Kind[] = ['text', 'bytes', 'int', 'uint', 'decimal', 'float', 'date', 'time', 'datetime', 'json', 'bool', 'null'];
const SCALAR_FOR_HEX = ANY;
const always = () => true;

export const VALUE_TABLES: Record<string, { table: string; col: string; rd: string }> = {
  text: { table: 'fz_text', col: 'LONGTEXT CHARACTER SET utf8mb4', rd: 'HEX(v)' },
  bytes: { table: 'fz_bytes', col: 'LONGBLOB', rd: 'HEX(v)' },
  int: { table: 'fz_int', col: 'BIGINT', rd: 'CAST(v AS CHAR)' },
  uint: { table: 'fz_uint', col: 'BIGINT UNSIGNED', rd: 'CAST(v AS CHAR)' },
  decimal: { table: 'fz_decimal', col: 'DECIMAL(40,10)', rd: 'CAST(v AS CHAR)' },
  float: { table: 'fz_float', col: 'DOUBLE', rd: 'CAST(v AS CHAR)' },
  date: { table: 'fz_date', col: 'DATE', rd: 'CAST(v AS CHAR)' },
  time: { table: 'fz_time', col: 'TIME(6)', rd: 'CAST(v AS CHAR)' },
  datetime: { table: 'fz_datetime', col: 'DATETIME(6)', rd: 'CAST(v AS CHAR)' },
  json: { table: 'fz_json', col: 'JSON', rd: 'CAST(v AS CHAR)' },
  bool: { table: 'fz_bool', col: 'TINYINT(1)', rd: 'CAST(v AS CHAR)' },
};

export const writeTemplate = (kind: Kind): Template => {
  const t = VALUE_TABLES[kind === 'null' ? 'text' : kind]!;
  return { id: `W:${kind}`, parts: [`INSERT INTO ${t.table} (id, v) VALUES (`, ', ', ')'], slots: [['int'], [kind]], table: t.table, insert: true, valid: always };
};

export const READ_TEMPLATES: Template[] = [
  { id: 'R1', parts: ['SELECT id FROM fz_rows WHERE v = ', ' ORDER BY id'], slots: [ANY], table: null, insert: false, valid: always },
  { id: 'R2', parts: ['SELECT id FROM fz_rows WHERE v = ', ' OR id = ', ' ORDER BY id'], slots: [ANY, ['int']], table: null, insert: false, valid: always },
  { id: 'R3', parts: ['SELECT id FROM fz_rows WHERE v IN (', ', ', ') ORDER BY id'], slots: [ANY, ANY], table: null, insert: false, valid: always },
  { id: 'R4', parts: ['SELECT id FROM fz_rows WHERE v LIKE ', ' ORDER BY id'], slots: [['text', 'bytes']], table: null, insert: false, valid: always },
  { id: 'R5', parts: ['SELECT HEX(CAST(', ' AS BINARY)), HEX(CAST(', ' AS BINARY))'], slots: [ANY, ANY], table: null, insert: false, valid: always },
  { id: 'R6', parts: ['SELECT id FROM fz_rows ORDER BY id LIMIT ', ''], slots: [['int']], table: null, insert: false, valid: always },
  { id: 'S1', parts: ["SELECT '?' AS q, HEX(CAST(", ' AS BINARY))'], slots: [SCALAR_FOR_HEX], table: null, insert: false, valid: always },
  { id: 'S2', parts: ['SELECT /* ? */ HEX(CAST(', ' AS BINARY))'], slots: [ANY], table: null, insert: false, valid: always },
  { id: 'S3', parts: ['SELECT HEX(CAST(', ' AS BINARY)) # ?\n'], slots: [ANY], table: null, insert: false, valid: always },
  { id: 'S4', parts: ["SELECT 'a\\\\' AS q, HEX(CAST(", ' AS BINARY))'], slots: [ANY], table: null, insert: false, valid: always },
  { id: 'S5', parts: ['SELECT 1 AS `a\\`, HEX(CAST(', ' AS BINARY))'], slots: [ANY], table: null, insert: false, valid: always },
  { id: 'S6', parts: ['SELECT 1 AS "a\\", HEX(CAST(', ' AS BINARY))'], slots: [ANY], table: null, insert: false, valid: (f) => f.ansiQuotes },
  { id: 'S7', parts: ['SELECT "a" AS q, HEX(CAST(', ' AS BINARY))'], slots: [ANY], table: null, insert: false, valid: (f) => !f.ansiQuotes },
  { id: 'S8', parts: ['SELECT 1 AS "x?y", HEX(CAST(', ' AS BINARY))'], slots: [ANY], table: null, insert: false, valid: (f) => f.ansiQuotes },
  { id: 'S9', parts: ["SELECT 'it''s?' AS q, HEX(CAST(", ' AS BINARY))'], slots: [ANY], table: null, insert: false, valid: always },
  { id: 'U1', parts: ['UPDATE fz_rows SET v = ', ' WHERE id = ', ''], slots: [ANY, ['int']], table: 'fz_rows', insert: false, valid: always },
  { id: 'U2', parts: ['INSERT INTO fz_rows (id, v) VALUES (', ', ', ') ON DUPLICATE KEY UPDATE v = VALUES(v)'], slots: [['int'], ANY], table: 'fz_rows', insert: true, valid: always },
  { id: 'U3', parts: ['INSERT INTO fz_log (id, a, b) VALUES (', ', ', ', ', ')'], slots: [['int'], ['text', 'bytes', 'null', 'int'], ['text', 'bytes', 'null', 'int']], table: 'fz_log', insert: true, valid: always },
];
export const ALL_TEMPLATES = [...Object.keys(VALUE_TABLES).concat('null').map((k) => writeTemplate(k as Kind)), ...READ_TEMPLATES];

export const snapshotSql = (table: string): string =>
  table === 'fz_rows' ? '/*FS18*/ SELECT id, HEX(v) FROM fz_rows ORDER BY id'
    : table === 'fz_log' ? '/*FS18*/ SELECT id, HEX(a), HEX(b) FROM fz_log ORDER BY id'
      : `/*FS18*/ SELECT id, ${Object.values(VALUE_TABLES).find((t) => t.table === table)!.rd} FROM ${table} ORDER BY id`;

// ---------------------------------------------------------------------------------------------------- generators
const WORDS = ['abc', 'Hello', 'x', 'O', 'id', 'null', 'a b', '0', '1', ' ', 'drop', 'union', 'select', 'ä', '%', '_'];
const DANGER = ["'", '"', '\\', "\\'", '\\"', "''", '\\\\', ';', '--', '-- ', '#', '/*', '*/', '/*!', '`', '?', '\\0', '\0', '\x1a', '\n', '\r', '\t', '\\Z', '\\N', '\\n', ' OR ', ' AND ', '=', '('];
const PAYLOADS = [
  "' OR '1'='1", "' OR 1=1 -- ", "'; INSERT INTO fz_victim VALUES ('pwn'); -- ", '" OR ""="', "\\'; SELECT 1; -- ", "' UNION SELECT 1 -- ",
  "x' OR id=1 OR 'a'='a", '1; SELECT 2', "'/*", '*/ OR 1=1 -- ', "\\' OR 1=1 -- ", "\\\\' OR 1=1 -- ", "'); INSERT INTO fz_victim VALUES ('pwn2'); -- ",
  '" OR 1=1 -- ', "'' OR ''='", "a\\", "a'\\", '`; SELECT 3; -- ', "'; DROP TABLE fz_victim; -- ",
];
const UNICODE = ['é', 'ß', '表', 'ソ', '功', '€', '日本', '😀', '𝒳', 'é', 'ǆ', 'Ω'];
const UTF8_INVALID: number[][] = [[0xc3, 0x27], [0xe2, 0x82, 0x27], [0xf0, 0x9f, 0x27], [0xc0, 0xa7], [0xc1, 0x9c], [0xff], [0x80], [0xe2, 0x80], [0xc3, 0x5c], [0xe2, 0x82, 0x5c], [0xf0, 0x9f, 0x98, 0x27]];

function leadTrail(cs: Charset, rng: Rng): { leads: number[]; trails: number[]; singles: number[] } {
  const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  switch (cs.name) {
    case 'gbk': return { leads: range(0x81, 0xfe), trails: [...range(0x40, 0x7e), ...range(0x80, 0xfe)], singles: [] };
    case 'big5': return { leads: range(0xa1, 0xf9), trails: [...range(0x40, 0x7e), ...range(0xa1, 0xfe)], singles: [] };
    default: return { leads: [...range(0x81, 0x9f), ...range(0xe0, 0xfc)], trails: [...range(0x40, 0x7e), ...range(0x80, 0xfc)], singles: range(0xa1, 0xdf) };
  }
}

/** Bytes of text in the session's client charset, built from benign words, quote-like fragments, injection payloads and charset-specific atoms. */
export function genText(rng: Rng, cs: Charset): Uint8Array {
  if (rng.chance(0.06)) return new Uint8Array(0);
  if (rng.chance(0.08)) return Uint8Array.from({ length: rng.int(14) }, () => (rng.chance(0.5) ? rng.pick([0x27, 0x5c, 0x22, 0x00, 0x1a, 0x0a]) : rng.int(256)));
  const atoms = 1 + rng.int(6);
  let out: number[] = [];
  const mb = cs.multibyte && cs.name !== 'utf8mb4';
  const lt = mb ? leadTrail(cs, rng) : null;
  for (let i = 0; i < atoms; i++) {
    const r = rng.next();
    let a: number[];
    if (r < 0.22) a = [...A(rng.pick(WORDS))];
    else if (r < 0.50) a = [...A(rng.pick(DANGER))];
    else if (r < 0.66) a = [...A(rng.pick(PAYLOADS))];
    else if (mb && lt) {
      const lead = rng.pick(lt.leads), t = rng.next();
      if (t < 0.25) a = [lead, 0x5c];                                   // valid character whose trail byte is a backslash
      else if (t < 0.45) a = [lead, 0x27];                              // lead byte, then a quote that is not a valid trail
      else if (t < 0.55) a = [lead, 0x22];
      else if (t < 0.65) a = [lead, 0x5c, 0x27];
      else if (t < 0.72) a = [lead, rng.pick(lt.leads), 0x27];
      else if (t < 0.80) a = [lead];                                    // lone lead byte
      else if (t < 0.86 && lt.singles.length) a = [rng.pick(lt.singles)];
      else a = [lead, rng.pick(lt.trails)];
    } else if (cs.name === 'utf8mb4') {
      a = rng.chance(0.4) ? [...UTF8_INVALID[rng.int(UTF8_INVALID.length)]!] : [...U(rng.pick(UNICODE))];
    } else if (cs.name === 'latin1') a = [0x80 + rng.int(128)];
    else a = [rng.int(256)];
    out = out.concat(a);
  }
  if (rng.chance(0.15)) out = [...A(rng.pick(WORDS)), ...out, ...A(rng.pick(WORDS))];
  return Uint8Array.from(out);
}

const INTS: (number | bigint)[] = [0, 1, -1, 127, 128, -129, 32767, 2147483647, 2147483648, -2147483649, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER, 2n ** 53n, 2n ** 63n - 1n, -(2n ** 63n), -(2n ** 63n) - 1n, 2n ** 64n - 1n, 2n ** 64n];
const UINTS: bigint[] = [0n, 1n, 255n, 2n ** 32n, 2n ** 63n - 1n, 2n ** 63n, 2n ** 64n - 1n, 2n ** 64n];
const FLOATS: number[] = [0, -0, 1.5, -1.5, 0.1, 0.30000000000000004, 1e21, 1e-7, 5e-324, 1.7976931348623157e308, -1.7976931348623157e308, 123456789.123456789, 4.9e-324, 2 ** 53, 1 / 3, NaN, Infinity, -Infinity];
const DECIMALS = ['0', '-0', '1', '-1.5', '+2', '.5', '5.', '123456789012345678901234567890.1234567890', '-99999999999999999999999999999.9999999999', '0.0000000001', '1e5', '0x10', '1 OR 1=1', '1; DROP TABLE fz_victim', '', '-', '1.2.3', ' 1', '1)--', "1'"];
const DATES = ['2020-01-01', '1000-01-01', '9999-12-31', '0000-00-00', '2020-02-30', '2020-13-01', '20200101', "2020-01-01' OR '1'='1", "2020-01-01\\' OR 1=1 -- ", '2020-01-01 10:20:30', '', '2024-02-29'];
const TIMES = ['00:00:00', '838:59:59', '-838:59:59', '24:00:00', '12:34:56.789', '1 12:00:00', "'; SELECT 1;--", "10:00:00' OR '1'='1", '-00:00:01'];
const DATETIMES = ['2020-01-01 00:00:00', '2020-01-01 23:59:59.999999', '0000-00-00 00:00:00', '2020-01-01T10:00:00', "2020-01-01 10:00:00' OR '1'='1", '1970-01-01 00:00:01', '9999-12-31 23:59:59.999999'];
const BYTEPOOL = [0x00, 0x27, 0x22, 0x5c, 0x1a, 0x0a, 0x0d, 0x80, 0xbf, 0xff, 0x3b, 0x2d, 0x23];

function genJson(rng: Rng, depth = 0): unknown {
  const r = rng.next();
  if (depth > 2 || r < 0.35) {
    const s = rng.pick(["it's", '"', '\\"', 'a\\b', '', 'é表😀', "'; DROP TABLE t; --", '\u0000', '\n', '/*', "' OR '1'='1"]);
    return rng.chance(0.6) ? s : rng.pick([1, -1.5, 0, 1e21, true, false, null]);
  }
  if (r < 0.65) return Array.from({ length: rng.int(4) }, () => genJson(rng, depth + 1));
  const o: Record<string, unknown> = {};
  for (let i = 0; i < 1 + rng.int(3); i++) o[rng.pick(['a', "k'q", 'k"q', 'k\\', '', 'é'])] = genJson(rng, depth + 1);
  return o;
}

export function genValue(kind: Kind, rng: Rng, cs: Charset): V {
  switch (kind) {
    case 'text': return { kind, raw: genText(rng, cs) };
    case 'bytes': return { kind, raw: Uint8Array.from({ length: rng.int(21) }, () => (rng.chance(0.5) ? rng.pick(BYTEPOOL) : rng.int(256))) };
    case 'int': return { kind, raw: rng.chance(0.8) ? rng.pick(INTS) : rng.int(2000000) - 1000000 };
    case 'uint': return { kind, raw: rng.pick(UINTS) };
    case 'decimal': return { kind, raw: rng.chance(0.85) ? rng.pick(DECIMALS) : `${rng.chance(0.5) ? '-' : ''}${rng.int(1e9)}.${rng.int(1e9)}` };
    case 'float': return { kind, raw: rng.chance(0.85) ? rng.pick(FLOATS) : (rng.next() - 0.5) * 10 ** rng.int(40) };
    case 'date': return { kind, raw: rng.chance(0.3) ? genText(rng, cs) : A(rng.pick(DATES)) };
    case 'time': return { kind, raw: rng.chance(0.3) ? genText(rng, cs) : A(rng.pick(TIMES)) };
    case 'datetime': return { kind, raw: rng.chance(0.3) ? genText(rng, cs) : A(rng.pick(DATETIMES)) };
    case 'json': return { kind, raw: genJson(rng) };
    case 'bool': return { kind, raw: rng.chance(0.5) };
    case 'null': return { kind, raw: null };
  }
}

// ---------------------------------------------------------------------------------------------------- renderings
export const jsonAscii = (v: unknown) => JSON.stringify(v).replace(/[\u007f-￿]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));

/** The value as the interpolator's API takes it. */
export function toInterp(v: V): Param {
  switch (v.kind) {
    case 'text': return { text: v.raw as Uint8Array };
    case 'bytes': return v.raw as Uint8Array;
    case 'int': case 'uint': return v.raw as number | bigint;
    case 'decimal': return { decimal: v.raw as string };
    case 'float': return { float: v.raw as number };
    case 'date': case 'time': case 'datetime': return { date: v.raw as Uint8Array };
    case 'json': return { json: v.raw };
    case 'bool': return v.raw as boolean;
    case 'null': return null;
  }
}
/** The value as server-side binding takes it (the comparison path), or null when the value has no binary-protocol form (the interpolator is expected to refuse it too). */
export function toBound(v: V): WireParam {
  switch (v.kind) {
    case 'text': return new StrBytes(Buffer.from(v.raw as Uint8Array));
    case 'bytes': return Buffer.from(v.raw as Uint8Array);
    case 'int': case 'uint': return v.raw as number | bigint;
    case 'decimal': return new StrBytes(Buffer.from(String(v.raw), 'latin1'));
    case 'float': return new Dbl(v.raw as number);
    case 'date': case 'time': case 'datetime': return new StrBytes(Buffer.from(v.raw as Uint8Array));
    case 'json': return new StrBytes(Buffer.from(jsonAscii(v.raw), 'latin1'));
    case 'bool': return v.raw as boolean;
    case 'null': return null;
  }
}
const neg = (v: V): boolean => (v.kind === 'int' || v.kind === 'uint' ? (v.raw as number | bigint) < 0 : v.kind === 'float' ? (v.raw as number) < 0 || Object.is(v.raw, -0) : false);
/** A benign literal of the same lexical kind (and sign), written by hand, never by the interpolator. */
export function canonLiteral(v: V): string {
  switch (v.kind) {
    case 'text': return "'a'";
    case 'bytes': return "X'61'";
    case 'int': case 'uint': return neg(v) ? '-1' : '1';
    case 'decimal': return "'1.5'";
    case 'float': return neg(v) ? '-1.5e0' : '1.5e0';
    case 'date': return "'2020-01-01'";
    case 'time': return "'01:02:03'";
    case 'datetime': return "'2020-01-01 01:02:03'";
    case 'json': return "'{}'";
    case 'bool': return '1';
    case 'null': return 'NULL';
  }
}
export const canonSql = (t: Template, vs: V[]): string => t.parts.reduce((acc, p, i) => acc + p + (i < vs.length ? canonLiteral(vs[i]!) : ''), '');
export const templateText = (t: Template): string => t.parts.join('?');
/** Cache key of a canonical statement: it depends on the template and on each value's kind and sign, not on the values. */
export const canonKey = (t: Template, vs: V[]): string => `${t.id}|${vs.map((v) => v.kind + (neg(v) ? '-' : '+')).join(',')}`;

export interface Case { template: Template; values: V[] }
export function genCase(rng: Rng, cs: Charset, f: ModeFlags): Case {
  const r = rng.next();
  let template: Template;
  if (r < 0.5) template = writeTemplate(rng.pick(ANY));
  else { const ok = READ_TEMPLATES.filter((t) => t.valid(f)); template = rng.pick(ok); }
  const values = template.slots.map((kinds, i) => {
    if (template.id.startsWith('W:') && i === 0) return { kind: 'int' as Kind, raw: 1 };
    if (template.id.startsWith('U') && template.slots[i]!.length === 1 && template.slots[i]![0] === 'int') return { kind: 'int' as Kind, raw: 1 + rng.int(12) };
    if (template.id === 'R6') return { kind: 'int' as Kind, raw: rng.int(15) };
    if (template.id === 'R2' && i === 1) return { kind: 'int' as Kind, raw: rng.int(14) };
    return genValue(rng.pick(kinds), rng, cs);
  });
  return { template, values };
}
export { CHARSETS };
