import { describe, expect, test } from 'bun:test';
import { interp, jit, planColumn, Refused, type ColDef, type Fmt } from './lib/codec.ts';

const col = (type: number, extra: Partial<ColDef> = {}): ColDef => ({ name: 'c', type, flags: 0, charset: 63, decimals: 0, ...extra });
const utf8Ids = new Set([45, 255]);
function decode(def: ColDef, fmt: Fmt, bytes: number[], model: 'string' | 'parts' = 'string', make = interp): unknown {
  const u = new Uint8Array(bytes);
  return make([planColumn(def, utf8Ids, true)], fmt, model)(u, new DataView(u.buffer), 0).c;
}
const str = (s: string) => [s.length, ...new TextEncoder().encode(s)];

for (const make of [interp, jit]) {
  describe(make.name, () => {
    test('text and binary agree on fixed bytes', () => {
      expect(decode(col(3), 'text', str('-7'), 'string', make)).toBe(-7);
      expect(decode(col(3), 'binary', [0, 0, 0xf9, 0xff, 0xff, 0xff], 'string', make)).toBe(-7);
      expect(decode(col(8, { flags: 32 }), 'binary', [0, 0, 255, 255, 255, 255, 255, 255, 255, 255], 'string', make)).toBe(18446744073709551615n);
      expect(decode(col(12, { decimals: 6 }), 'binary', [0, 0, 11, 0xe8, 7, 6, 15, 12, 34, 56, 0x40, 0xe2, 1, 0], 'string', make)).toBe('2024-06-15 12:34:56.123456');
      expect(decode(col(11), 'binary', [0, 0, 8, 1, 34, 0, 0, 0, 22, 59, 59], 'string', make)).toBe('-838:59:59');
    });
    test('NULL', () => {
      expect(decode(col(3), 'text', [0xfb], 'string', make)).toBe(null);
      expect(decode(col(3), 'binary', [0, 0b100], 'string', make)).toBe(null);
    });
  });
}
describe('strict refusals', () => {
  test('a string column in a non-utf8 result collation is refused', () => {
    expect(() => planColumn(col(253, { charset: 8 }), utf8Ids, true)).toThrow(Refused);
    expect(planColumn(col(253, { charset: 8 }), utf8Ids, false).kind).toBe('str');
  });
  test('UTF-16 digits and a short temporal are parse failures, not values', () => {
    expect(() => decode(col(3), 'text', [2, 0, 0x37])).toThrow();
    expect(() => decode(col(246), 'text', [2, 0, 0x37])).toThrow();
    expect(() => decode(col(10), 'text', str('2024-6-1'))).toThrow();
    expect(() => decode(col(12), 'binary', [0, 0, 5, 1, 2, 3, 4, 5])).toThrow();
  });
  // planted fault: a binary int read with the wrong signedness must be visible to a comparison against the reference
  test('planted: ignoring the UNSIGNED flag changes the value', () => {
    const row = [0, 0, 0xff, 0xff, 0xff, 0xff];
    expect(decode(col(3, { flags: 32 }), 'binary', row)).toBe(4294967295);
    expect(decode(col(3), 'binary', row)).not.toBe(4294967295);
  });
});
