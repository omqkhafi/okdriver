// Fixed bytes and strings with known values, and planted decoder faults the comparison must catch.
import { describe, expect, test } from 'bun:test';
import { binary, strictText, lenientText, DecodeRefused, daysFromCivil } from './lib/codec.ts';

const bytes = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));
// interval: 14706.7 s, -3 days, -10 months, as interval_send lays it out (time, day, month).
const IV = bytes('000000036c966ee0' + 'fffffffd' + 'fffffff6');
// timetz: 12:34:56.000001 at +05:45:30; the wire holds the offset in seconds west.
const TZ = bytes('0000000a8bda1c01' + 'ffffaf06');

describe('binary', () => {
  test('known values', () => {
    expect(binary.interval(IV)).toBe('-10,-3,14706700000');
    expect(binary.timetz(TZ)).toBe('45296000001,20730');
    expect(binary.date(bytes('ffffffff'))).toBe('-1');
    expect(binary.date(bytes('7fffffff'))).toBe('inf');
    expect(binary.timestamptz(bytes('8000000000000000'))).toBe('-inf');
  });
  test('a wrong length is refused', () => expect(() => binary.date(bytes('00'))).toThrow(DecodeRefused));
  test('planted faults differ from the known value', () => {
    const v = new DataView(IV.buffer);
    const swapped = `${v.getInt32(8)},${v.getInt32(12)},${v.getBigInt64(0)}`; // days and months swapped
    const west = `${new DataView(TZ.buffer).getBigInt64(0)},${new DataView(TZ.buffer).getInt32(8)}`; // zone sign kept
    expect(swapped).not.toBe(binary.interval(IV));
    expect(west).not.toBe(binary.timetz(TZ));
  });
});

describe('text', () => {
  test('calendar against Date.UTC', () => {
    for (const [y, m, d] of [[2000, 1, 1], [1900, 2, 28], [2024, 2, 29], [9999, 12, 31], [-43, 3, 15]] as const) {
      const js = new Date(Date.UTC(2000, m - 1, d)); js.setUTCFullYear(y);
      expect(daysFromCivil(y, m, d)).toBe((js.getTime() - Date.UTC(2000, 0, 1)) / 86400000);
    }
  });
  test('known values', () => {
    expect(strictText.timestamptz('2024-03-05 04:05:06.000001+03')).toBe('762915906000001');
    expect(strictText.interval('-10 mons -3 days +04:05:06.7')).toBe('-10,-3,14706700000');
    expect(strictText.timetz('12:34:56.000001+05:45:30')).toBe('45296000001,20730');
  });
  test('other styles are refused, not read', () => {
    for (const s of ['05/03/2024', '03-05-2024', 'Tue Mar 05 2024', '05.03.2024']) expect(() => strictText.date(s)).toThrow(DecodeRefused);
    for (const s of ['P1Y2M3D', '1-2 +3 +4:05:06', '-1 2:03:04', '0', '@ 1 day ago', '']) expect(() => strictText.interval(s)).toThrow(DecodeRefused);
    for (const s of ['', 'abc', '\\\\x78']) expect(() => strictText.bytea(s)).toThrow(DecodeRefused);
  });
  test('the lenient control reads other styles wrongly, without an error', () => {
    expect(lenientText.date('05/03/2024')).not.toBe(strictText.date('2024-03-05'));
    expect(lenientText.interval('P1D')).toBe('0,0,0');
    expect(lenientText.bytea('abc')).toBe('');
  });
});
