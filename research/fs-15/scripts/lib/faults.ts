// Planted faults. Each returns a changed copy of one oracle's result, or null when there is nothing to plant.
import type { Cell, Result } from './canon.ts';

export interface Fault { kind: 'wrong-value' | 'dropped-row' | 'swapped-column'; row: number; column?: number; apply(r: Result): Result }

function wrong(c: Cell): Cell {
  if (c === null) return 'x:';
  if (c.endsWith(':')) return c + '00';
  return c.slice(0, -1) + (c.at(-1) === '0' ? '1' : '0');
}

const copy = (r: Extract<Result, { kind: 'rows' }>) => ({ ...r, rows: r.rows.map((x) => x.slice()) });

/** Every wrong value (one per column, first and last row), dropped row (first, middle, last) and column swap. */
export function faultsFor(r: Result): Fault[] {
  if (r.kind !== 'rows' || r.rows.length === 0) return [];
  const out: Fault[] = [];
  const rowsAt = (n: number[]) => [...new Set(n)];
  const edit = (f: Omit<Fault, 'apply'>, change: (x: Cell[][]) => void): Fault =>
    ({ ...f, apply: (y) => { const c = copy(y as Extract<Result, { kind: 'rows' }>); change(c.rows); return c; } });
  for (const row of rowsAt([0, r.rows.length - 1]))
    r.columns.forEach((_, column) => out.push(edit({ kind: 'wrong-value', row, column }, (x) => { x[row]![column] = wrong(x[row]![column]!); })));
  for (const row of rowsAt([0, r.rows.length >> 1, r.rows.length - 1]))
    out.push(edit({ kind: 'dropped-row', row }, (x) => { x.splice(row, 1); }));
  for (let column = 0; column + 1 < r.columns.length; column++) {
    // A swap of two equal columns changes nothing and is not a fault.
    if (r.rows.every((x) => x[column] === x[column + 1])) continue;
    const row = r.rows.findIndex((x) => x[column] !== x[column + 1]);
    out.push(edit({ kind: 'swapped-column', row, column }, (x) => { for (const y of x) [y[column], y[column + 1]] = [y[column + 1]!, y[column]!]; }));
  }
  return out;
}
