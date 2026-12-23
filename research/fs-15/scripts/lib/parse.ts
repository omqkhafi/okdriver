// Parsers for the text output of the command line clients. No dependency.
import { floatCell, parseFloatText, type Cell } from './canon.ts';

const NUL = 0;
function splitBytes(b: Buffer, sep: number): Buffer[] {
  const out: Buffer[] = [];
  let s = 0;
  for (let i = 0; i < b.length; i++) if (b[i] === sep) { out.push(b.subarray(s, i)); s = i + 1; }
  out.push(b.subarray(s));
  return out;
}

export const PSQL_NULL = Buffer.from('\x01N');
/** psql -qAtz0 -P null=\x01N: every field and every record ends in NUL. Text values cannot hold NUL. */
export function parsePsql(out: Buffer, ncols: number): (Buffer | null)[][] {
  if (out.length === 0) return [];
  const f = splitBytes(out, NUL);
  if (f.pop()!.length !== 0 || f.length % ncols !== 0) throw new Error(`psql output: ${f.length} fields for ${ncols} columns`);
  const rows: (Buffer | null)[][] = [];
  for (let i = 0; i < f.length; i += ncols) rows.push(f.slice(i, i + ncols).map((x) => (x.equals(PSQL_NULL) ? null : x)));
  return rows;
}

/** mysql/mariadb --batch (no --raw): header line, then rows; NUL, TAB, NL and backslash are escaped. */
export function parseBatch(out: Buffer): { header: string[]; rows: Buffer[][] } {
  if (out.length === 0) return { header: [], rows: [] };
  const lines = splitBytes(out, 10);
  if (lines.pop()!.length !== 0) throw new Error('batch output does not end in a newline');
  const unescape = (f: Buffer): Buffer => {
    if (!f.includes(92)) return f;
    const r: number[] = [];
    for (let i = 0; i < f.length; i++) {
      if (f[i] !== 92) { r.push(f[i]!); continue; }
      const n = f[++i];
      if (n === 48) r.push(0); else if (n === 110) r.push(10); else if (n === 116) r.push(9); else if (n === 92) r.push(92);
      else throw new Error('unknown escape in batch output');
    }
    return Buffer.from(r);
  };
  const [head, ...body] = lines.map((l) => splitBytes(l, 9).map(unescape));
  return { header: head!.map((h) => h.toString('utf8')), rows: body };
}

/** --xml output, read only for which fields are NULL (xsi:nil): the XML form is lossy for values. */
export function parseXmlNulls(out: Buffer): boolean[][] {
  const s = out.toString('latin1');
  const rows: boolean[][] = [];
  for (const row of s.matchAll(/<row>([\s\S]*?)<\/row>/g))
    rows.push([...row[1]!.matchAll(/<field name="[^"]*"( xsi:nil="true" \/>|>[\s\S]*?<\/field>)/g)].map((m) => m[1]!.startsWith(' xsi:nil')));
  return rows;
}

export interface CliColumn { name: string; type: string; collation: number; flags: string[] }
/** The "Field N:" blocks of --column-type-info -t. */
export function parseColumnInfo(out: Buffer): CliColumn[] {
  const s = out.toString('utf8');
  return [...s.matchAll(/^Field\s+\d+:\s+`(.*)`\n[\s\S]*?^Type:\s+(\S+).*\n^Collation:\s+\S+ \((\d+)\)\n[\s\S]*?^Flags:[ \t]*(.*)$/gm)]
    .map((m) => ({ name: m[1]!, type: m[2]!, collation: Number(m[3]), flags: m[4]!.trim().split(/\s+/).filter(Boolean) }));
}

/** sqlite3 .mode quote with headers: comma separated SQL literals; a record ends at an unquoted newline. */
export function parseQuote(out: Buffer): { header: string[]; rows: Cell[][] } {
  const records: { raw: string; quoted: boolean; bytes: Buffer }[][] = [];
  let i = 0;
  let rec: { raw: string; quoted: boolean; bytes: Buffer }[] = [];
  while (i < out.length) {
    if (out[i] === 39 || ((out[i] === 88) && out[i + 1] === 39)) {
      const blob = out[i] === 88;
      i += blob ? 2 : 1;
      const v: number[] = [];
      for (;;) {
        if (i >= out.length) throw new Error('unterminated quoted value');
        if (out[i] === 39) { if (out[i + 1] === 39) { v.push(39); i += 2; continue; } i++; break; }
        v.push(out[i]!); i++;
      }
      rec.push({ raw: blob ? 'X' : "'", quoted: true, bytes: Buffer.from(v) });
    } else {
      let j = i;
      while (j < out.length && out[j] !== 44 && out[j] !== 10) j++;
      rec.push({ raw: out.subarray(i, j).toString('utf8'), quoted: false, bytes: Buffer.alloc(0) });
      i = j;
    }
    if (out[i] === 44) { i++; continue; }
    if (out[i] === 10) { i++; records.push(rec); rec = []; continue; }
    throw new Error(`unexpected byte after a value at ${i}`);
  }
  const [head, ...body] = records;
  if (!head) return { header: [], rows: [] };
  return {
    header: head.map((h) => h.bytes.toString('utf8')),
    rows: body.map((r) => r.map((v): Cell => {
      if (v.quoted) return (v.raw === 'X' ? 'b:' + Buffer.from(v.bytes.toString('latin1'), 'hex').toString('hex') : 't:' + v.bytes.toString('hex'));
      if (v.raw === 'NULL') return null;
      if (/^-?\d+$/.test(v.raw)) return 'i:' + v.raw;
      return realCell(v.raw);
    })),
  };
}
const realCell = (raw: string): string => floatCell(8, parseFloatText(raw));
