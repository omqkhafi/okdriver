// The canonical cell form and the comparison. No driver, decoder or CLI is imported here.
//
// A cell is null (SQL NULL) or a tagged string:
//   x:<hex>   exact bytes of the value as the server sent it in text (PostgreSQL bytea: the decoded bytes)
//   f4:<hex> / f8:<hex>   IEEE-754 bits, big endian, for floating point columns (NaN is one bit pattern)
//   i:<dec>   SQLite INTEGER storage class; t:<hex> TEXT; b:<hex> BLOB (SQLite types are per cell)
export type Cell = string | null;
export interface Column { name: string; type: string }
export type Result =
  | { kind: 'rows'; columns: Column[]; rows: Cell[][] }
  | { kind: 'done'; affected: number }
  | { kind: 'error'; code: string };

export const bytesCell = (b: Uint8Array): string => 'x:' + Buffer.from(b).toString('hex');
export const textCell = (s: string): string => bytesCell(Buffer.from(s, 'utf8'));

export function floatCell(width: 4 | 8, n: number): string {
  const b = Buffer.alloc(width);
  if (Number.isNaN(n)) return width === 4 ? 'f4:7fc00000' : 'f8:7ff8000000000000';
  if (width === 4) b.writeFloatBE(Math.fround(n)); else b.writeDoubleBE(n);
  return `f${width}:` + b.toString('hex');
}
/** Server text of a float ("Infinity", "-Infinity", "NaN", "Inf", "9.0e+999", "-0") to a number. */
export function parseFloatText(s: string): number {
  if (/^[+-]?inf(inity)?$/i.test(s)) return s.startsWith('-') ? -Infinity : Infinity;
  return Number(s);
}

/** Readable form of a cell for a report. */
export function show(c: Cell | undefined): string {
  if (c === undefined) return '(absent)';
  if (c === null) return 'NULL';
  const i = c.indexOf(':');
  const tag = c.slice(0, i), v = c.slice(i + 1);
  if (tag === 'x' || tag === 't') {
    const s = JSON.stringify(Buffer.from(v, 'hex').toString('utf8'));
    return `${tag}:${s.length > 60 ? s.slice(0, 57) + '..."' : s}`;
  }
  return c.length > 70 ? c.slice(0, 67) + '...' : c;
}

export interface Difference {
  statement: string; a: string; b: string;
  what: 'kind' | 'column-count' | 'column-name' | 'column-type' | 'row-count' | 'cell' | 'affected' | 'error-code';
  row?: number; column?: number; columnName?: string; left: string; right: string;
}

/** Cells an oracle is known not to be able to report exactly (frozen in the corpus, each with a reason). */
export interface Limit { oracle: string; column: number; reason: string }

export function compareTwo(statement: string, a: string, x: Result, b: string, y: Result, limits: Limit[] = []): Difference[] {
  const d: Difference[] = [];
  const add = (what: Difference['what'], left: string, right: string, at: Partial<Difference> = {}) =>
    d.push({ statement, a, b, what, left, right, ...at });
  if (x.kind !== y.kind) { add('kind', describe(x), describe(y)); return d; }
  if (x.kind === 'error' && y.kind === 'error') { if (x.code !== y.code) add('error-code', x.code, y.code); return d; }
  if (x.kind === 'done' && y.kind === 'done') { if (x.affected !== y.affected) add('affected', String(x.affected), String(y.affected)); return d; }
  if (x.kind !== 'rows' || y.kind !== 'rows') return d;
  const mine = limits.filter((l) => l.oracle === a || l.oracle === b);
  const noHeader = mine.some((l) => l.column === -1);
  if (!noHeader && x.columns.length !== y.columns.length) { add('column-count', String(x.columns.length), String(y.columns.length)); return d; }
  if (!noHeader) x.columns.forEach((c, i) => {
    const o = y.columns[i]!;
    if (c.name !== o.name) add('column-name', c.name, o.name, { column: i });
    if (c.type !== o.type) add('column-type', c.type, o.type, { column: i, columnName: c.name });
  });
  if (x.rows.length !== y.rows.length) add('row-count', String(x.rows.length), String(y.rows.length));
  const limited = new Set(mine.map((l) => l.column));
  for (let r = 0; r < Math.min(x.rows.length, y.rows.length); r++) {
    for (let i = 0; i < x.columns.length; i++) {
      const l = x.rows[r]![i], m = y.rows[r]![i];
      if (l !== m && !limited.has(i)) add('cell', show(l), show(m), { row: r, column: i, columnName: x.columns[i]!.name });
    }
  }
  return d;
}

const describe = (r: Result): string => (r.kind === 'error' ? `error ${r.code}` : r.kind === 'done' ? `done ${r.affected}` : `rows ${r.rows.length}`);

export function compareAll(statement: string, results: Record<string, Result>, limits: Limit[] = []): Difference[] {
  const names = Object.keys(results);
  const out: Difference[] = [];
  for (let i = 0; i < names.length; i++)
    for (let j = i + 1; j < names.length; j++)
      out.push(...compareTwo(statement, names[i]!, results[names[i]!]!, names[j]!, results[names[j]!]!, limits));
  return out;
}

export const formatDifference = (d: Difference): string =>
  `${d.statement}: ${d.a} <> ${d.b}: ${d.what}${d.row === undefined ? '' : ` row ${d.row}`}${d.column === undefined ? '' : ` column ${d.column}`}${d.columnName === undefined ? '' : ` (${d.columnName})`}: ${d.left} | ${d.right}`;
