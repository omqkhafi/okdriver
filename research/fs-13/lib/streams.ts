// Deterministic message sequences: the two benchmark streams and the building blocks the correctness corpus reuses.
import { prng, int } from './prng.ts';
import { encodeAll, type Msg, type FieldDesc, type Col, type Encoded } from './oracle.ts';

const enc = new TextEncoder();
const bytes = (s: string): Uint8Array => enc.encode(s);
const WORDS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima', 'mike', 'november', 'oscar', 'papa', 'quebec', 'romeo', 'sierra', 'tango'];
const text = (r: () => number, lo: number, hi: number): string => {
  const n = int(r, lo, hi);
  let s = '';
  while (s.length < n) s += (s ? ' ' : '') + WORDS[int(r, 0, WORDS.length - 1)];
  return s.slice(0, n);
};
const FIELDS = (n: number): FieldDesc[] => {
  const all: FieldDesc[] = [
    { name: 'id', tableOid: 16385, column: 1, typeOid: 23, typeSize: 4, typeMod: -1, format: 0 },
    { name: 'name', tableOid: 16385, column: 2, typeOid: 25, typeSize: -1, typeMod: -1, format: 0 },
    { name: 'email', tableOid: 16385, column: 3, typeOid: 1043, typeSize: -1, typeMod: 260, format: 0 },
    { name: 'created_at', tableOid: 16385, column: 4, typeOid: 1114, typeSize: 8, typeMod: -1, format: 0 },
    { name: 'score', tableOid: 16385, column: 5, typeOid: 1700, typeSize: -1, typeMod: 655366, format: 0 },
    { name: 'bio', tableOid: 16385, column: 6, typeOid: 25, typeSize: -1, typeMod: -1, format: 0 },
    { name: 'flag', tableOid: 16385, column: 7, typeOid: 16, typeSize: 1, typeMod: -1, format: 0 },
    { name: 'blob', tableOid: 16385, column: 8, typeOid: 17, typeSize: -1, typeMod: -1, format: 1 },
  ];
  return all.slice(0, n);
};
const row = (r: () => number, n: number, i: number): Col[] => {
  const all: Col[] = [
    bytes(String(100000 + i)),
    bytes(`${WORDS[int(r, 0, 19)]}_${int(r, 0, 9999)}`),
    bytes(`${WORDS[int(r, 0, 19)]}.${WORDS[int(r, 0, 19)]}@example.test`),
    bytes(`2026-11-${String(int(r, 10, 28))} ${String(int(r, 10, 23))}:${String(int(r, 10, 59))}:${String(int(r, 10, 59))}.${String(int(r, 100000, 999999))}`),
    r() < 0.1 ? null : bytes((r() * 10000).toFixed(2)),
    r() < 0.2 ? null : bytes(text(r, 20, 160)),
    bytes(r() < 0.5 ? 't' : 'f'),
    Uint8Array.from({ length: int(r, 0, 24) }, () => int(r, 0, 255)),
  ];
  return all.slice(0, n);
};

const ok = (r: () => number): Msg[] => [
  { k: 'AuthOk' },
  ...[['server_version', '17.5'], ['server_encoding', 'UTF8'], ['client_encoding', 'UTF8'], ['DateStyle', 'ISO, MDY'], ['integer_datetimes', 'on'], ['IntervalStyle', 'postgres'],
    ['is_superuser', 'off'], ['session_authorization', 'app'], ['standard_conforming_strings', 'on'], ['TimeZone', 'Etc/UTC'], ['application_name', 'fs13'], ['scram_iterations', '4096']]
    .map(([name, value]): Msg => ({ k: 'ParameterStatus', name: name!, value: value! })),
  { k: 'BackendKeyData', pid: int(r, 1000, 99999), secret: int(r, -2147483648, 2147483647) },
  { k: 'ReadyForQuery', status: 73 },
];

/** Stream 1: dominated by DataRow. 5 result sets of 1,000 rows of 6 columns, each with its RowDescription, CommandComplete and ReadyForQuery. */
export const dataStream = (seed = 13): Msg[] => {
  const r = prng(seed);
  const out: Msg[] = [];
  for (let q = 0; q < 5; q++) {
    out.push({ k: 'ParseComplete' }, { k: 'BindComplete' }, { k: 'RowDescription', fields: FIELDS(6) });
    for (let i = 0; i < 1000; i++) out.push({ k: 'DataRow', columns: row(r, 6, i) });
    out.push({ k: 'CommandComplete', tag: 'SELECT 1000' }, { k: 'ReadyForQuery', status: 73 });
  }
  return out;
};

/** Stream 2: a SASL login, then 400 small statements: 0 to 12 rows of 1 to 8 columns, now and then a notice, now and then an error. */
export const mixedStream = (seed = 31): Msg[] => {
  const r = prng(seed);
  const out: Msg[] = [
    { k: 'AuthSASL', mechs: ['SCRAM-SHA-256', 'SCRAM-SHA-256-PLUS'] },
    { k: 'AuthSASLContinue', data: [...bytes('r=fyko+d2lbbFgONRv9qkxdawL3rfcNHYJY1ZVvWVs7j,s=QSXCR+Q6sek8bf92,i=4096')] },
    { k: 'AuthSASLFinal', data: [...bytes('v=rmF9pqV8S7suAoZWja4dJRkFsKQ=')] },
    ...ok(r),
  ];
  for (let q = 0; q < 400; q++) {
    const kind = r();
    if (kind < 0.1) {
      out.push({ k: 'ParseComplete' }, { k: 'ErrorResponse', fields: [[83, 'ERROR'], [86, 'ERROR'], [67, '42P01'], [77, `relation "t${int(r, 0, 99)}" does not exist`], [80, '15'], [70, 'parse_relation.c'], [76, '1384'], [82, 'parserOpenTable']] }, { k: 'ReadyForQuery', status: 73 });
      continue;
    }
    const cols = int(r, 1, 8);
    out.push({ k: 'ParseComplete' }, { k: 'BindComplete' }, { k: 'RowDescription', fields: FIELDS(cols) });
    const rows = int(r, 0, 12);
    for (let i = 0; i < rows; i++) out.push({ k: 'DataRow', columns: row(r, cols, i) });
    if (r() < 0.15) out.push({ k: 'NoticeResponse', fields: [[83, 'NOTICE'], [67, '00000'], [77, 'identifier will be truncated'], [87, 'x']] });
    out.push({ k: 'CommandComplete', tag: `SELECT ${rows}` }, { k: 'ReadyForQuery', status: r() < 0.9 ? 73 : 84 });
  }
  return out;
};

export const counts = (msgs: Msg[]): Record<string, number> => {
  const c: Record<string, number> = {};
  for (const m of msgs) c[m.k] = (c[m.k] ?? 0) + 1;
  return c;
};

/** Chunks of a stream: fixed size, or sizes drawn from [1, 127] with a seeded generator ("fragmented": every boundary class occurs often). */
export const chunkFixed = (b: Uint8Array, size: number): Uint8Array[] => {
  const out: Uint8Array[] = [];
  for (let o = 0; o < b.length; o += size) out.push(b.slice(o, Math.min(o + size, b.length)));
  return out;
};
export const chunkRandom = (b: Uint8Array, seed: number, lo = 1, hi = 127): Uint8Array[] => {
  const r = prng(seed);
  const out: Uint8Array[] = [];
  for (let o = 0; o < b.length;) { const n = Math.min(int(r, lo, hi), b.length - o); out.push(b.slice(o, o + n)); o += n; }
  return out;
};

export interface Cell { id: string; stream: 'data' | 'mixed'; chunking: '16k' | 'fragmented'; chunks: Uint8Array[]; messages: number; bytes: number }
export const buildCells = (): { cells: Cell[]; encoded: Record<string, Encoded> } => {
  const data = encodeAll(dataStream());
  const mixed = encodeAll(mixedStream());
  const mk = (stream: 'data' | 'mixed', e: Encoded, chunking: '16k' | 'fragmented'): Cell => ({
    id: `${stream}-${chunking}`, stream, chunking,
    chunks: chunking === '16k' ? chunkFixed(e.bytes, 16384) : chunkRandom(e.bytes, stream === 'data' ? 7 : 11),
    messages: e.starts.length - 1, bytes: e.bytes.length,
  });
  return { cells: [mk('data', data, '16k'), mk('data', data, 'fragmented'), mk('mixed', mixed, '16k'), mk('mixed', mixed, 'fragmented')], encoded: { data, mixed } };
};
export { ok as loginMessages, FIELDS as fieldDescs, row as sampleRow, text as sampleText };
