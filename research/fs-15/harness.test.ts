// Offline tests of the comparison, the parsers and the fault planter. No server, CLI or driver is used here.
import { describe, expect, test } from 'bun:test';
import { bytesCell, compareAll, compareTwo, floatCell, parseFloatText, textCell, type Result } from './scripts/lib/canon.ts';
import { parseBatch, parseColumnInfo, parsePsql, parseQuote, parseXmlNulls, PSQL_NULL } from './scripts/lib/parse.ts';
import { faultsFor } from './scripts/lib/faults.ts';

const rows: Result = {
  kind: 'rows', columns: [{ name: 'a', type: 'int' }, { name: 'b', type: 'int' }],
  rows: [[textCell('1'), textCell('2')], [textCell('3'), null]],
};

describe('canonical form', () => {
  test('keeps negative zero, one NaN and the exact bytes', () => {
    expect(floatCell(8, -0)).not.toBe(floatCell(8, 0));
    expect(floatCell(8, parseFloatText('NaN'))).toBe('f8:7ff8000000000000');
    expect(floatCell(8, parseFloatText('9.0e+999'))).toBe(floatCell(8, parseFloatText('Infinity')));
    expect(bytesCell(new Uint8Array([0, 255]))).toBe('x:00ff');
  });
  test('NULL is not the empty string or the word NULL', () => {
    expect(new Set([null, textCell(''), textCell('NULL')]).size).toBe(3);
  });
});

describe('comparison', () => {
  test('names the oracles, the statement and the cell', () => {
    const other: Result = { ...rows, rows: [rows.rows[0]!, [textCell('4'), null]] };
    const d = compareAll('s1', { one: rows, two: other, three: rows });
    expect(d.map((x) => [x.statement, x.a, x.b, x.row, x.column])).toEqual([['s1', 'one', 'two', 1, 0], ['s1', 'two', 'three', 1, 0]]);
  });
  test('a limit hides only the named oracle and column', () => {
    const other: Result = { ...rows, rows: [[textCell('9'), textCell('9')], rows.rows[1]!] };
    const d = compareTwo('s', 'one', rows, 'two', other, [{ oracle: 'two', column: 0, reason: 'r' }]);
    expect(d.map((x) => x.column)).toEqual([1]);
    expect(compareTwo('s', 'one', rows, 'three', other, [{ oracle: 'two', column: 0, reason: 'r' }]).length).toBe(2);
  });
  test('errors compare by code, writes by count', () => {
    expect(compareTwo('s', 'a', { kind: 'error', code: '1' }, 'b', { kind: 'error', code: '2' })[0]!.what).toBe('error-code');
    expect(compareTwo('s', 'a', { kind: 'done', affected: 1 }, 'b', { kind: 'done', affected: 0 })[0]!.what).toBe('affected');
    expect(compareTwo('s', 'a', { kind: 'error', code: '1' }, 'b', rows)[0]!.what).toBe('kind');
  });
});

describe('planted faults', () => {
  test('every fault of a small result is caught', () => {
    const faults = faultsFor(rows);
    expect(new Set(faults.map((f) => f.kind))).toEqual(new Set(['wrong-value', 'dropped-row', 'swapped-column']));
    for (const f of faults) expect(compareTwo('s', 'clean', rows, 'faulted', f.apply(rows)).length).toBeGreaterThan(0);
    expect(rows.rows[0]![0]).toBe(textCell('1'));
  });
  test('two equal columns are not counted as a swap', () => {
    const same: Result = { ...rows, rows: [[null, null]] };
    expect(faultsFor(same).some((f) => f.kind === 'swapped-column')).toBe(false);
  });
});

describe('CLI output parsers', () => {
  test('psql NUL separated', () => {
    const out = Buffer.concat([Buffer.from('a\0'), PSQL_NULL, Buffer.from('\0\0')]);
    expect(parsePsql(out, 3)[0]!.map((c) => c?.toString() ?? null)).toEqual(['a', null, '']);
    expect(parsePsql(Buffer.alloc(0), 3)).toEqual([]);
  });
  test('mysql batch escapes and xml NULLs', () => {
    const b = parseBatch(Buffer.from('a\tb\n\\0\\n\\t\\\\\rz\tNULL\n'));
    expect([...b.rows[0]![0]!]).toEqual([0, 10, 9, 92, 13, 122]);
    expect(parseXmlNulls(Buffer.from('<row>\n<field name="a">NULL</field>\n<field name="b" xsi:nil="true" />\n</row>'))).toEqual([[false, true]]);
  });
  test('column info with extended type and empty flags', () => {
    const block = (name: string, type: string, flags: string) => `Field   1:  \`${name}\`\nCatalog:    \`def\`\nType:       ${type}\nCollation:  x_ci (224)\nDecimals:   0\nFlags:      ${flags}\n\n`;
    expect(parseColumnInfo(Buffer.from(block('j', 'VAR_STRING (format=json)', '') + block('u', 'LONG', 'UNSIGNED NUM '))))
      .toEqual([{ name: 'j', type: 'VAR_STRING', collation: 224, flags: [] }, { name: 'u', type: 'LONG', collation: 224, flags: ['UNSIGNED', 'NUM'] }]);
  });
  test('sqlite quote mode', () => {
    const q = parseQuote(Buffer.from("'a','b','c','d'\nNULL,'x''y\nz',X'00ff',-1.5\n"));
    expect(q.header).toEqual(['a', 'b', 'c', 'd']);
    expect(q.rows[0]).toEqual([null, 't:' + Buffer.from("x'y\nz").toString('hex'), 'b:00ff', floatCell(8, -1.5)]);
  });
});
