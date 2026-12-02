// RESEARCH CODE, no safety claim. Character-set rules the interpolators need: where a multibyte character starts and
// ends, written from the servers' ctype sources as I understand them; the fuzzer exists to find where that is wrong.
export interface Charset {
  readonly name: string;
  /** Collation id sent in the handshake for this character set. */
  readonly collation: number;
  readonly multibyte: boolean;
  /** Length (>= 2) of the valid multibyte character starting at i, or 0 when none starts there. */
  mbLen(b: Uint8Array, i: number): number;
  /** The server's mbcharlen of a lead byte alone (> 1 for lead bytes), used by the lead-byte escape rule. */
  leadLen(byte: number): number;
  /** True when the byte alone is a character of the set (ASCII, plus the single-byte katakana of sjis and cp932). */
  singleOk(byte: number): boolean;
}

const single = (name: string, collation: number): Charset => ({ name, collation, multibyte: false, mbLen: () => 0, leadLen: () => 1, singleOk: () => true });

function twoByte(name: string, collation: number, head: (c: number) => boolean, tail: (c: number) => boolean, kana = false): Charset {
  return {
    name, collation, multibyte: true,
    mbLen: (b, i) => (i + 1 < b.length && head(b[i]!) && tail(b[i + 1]!) ? 2 : 0),
    leadLen: (c) => (head(c) ? 2 : 1),
    singleOk: (c) => c < 0x80 || (kana && c >= 0xa1 && c <= 0xdf),
  };
}

const between = (c: number, lo: number, hi: number) => c >= lo && c <= hi;
const utf8mb4: Charset = {
  name: 'utf8mb4', collation: 45, multibyte: true,
  mbLen(b, i) {
    const c = b[i]!;
    const cont = (j: number, lo = 0x80, hi = 0xbf) => j < b.length && between(b[j]!, lo, hi);
    if (between(c, 0xc2, 0xdf)) return cont(i + 1) ? 2 : 0;
    if (c === 0xe0) return cont(i + 1, 0xa0, 0xbf) && cont(i + 2) ? 3 : 0;
    if (c === 0xed) return cont(i + 1, 0x80, 0x9f) && cont(i + 2) ? 3 : 0;
    if (between(c, 0xe1, 0xef)) return cont(i + 1) && cont(i + 2) ? 3 : 0;
    if (c === 0xf0) return cont(i + 1, 0x90, 0xbf) && cont(i + 2) && cont(i + 3) ? 4 : 0;
    if (between(c, 0xf1, 0xf3)) return cont(i + 1) && cont(i + 2) && cont(i + 3) ? 4 : 0;
    if (c === 0xf4) return cont(i + 1, 0x80, 0x8f) && cont(i + 2) && cont(i + 3) ? 4 : 0;
    return 0;
  },
  leadLen: (c) => (between(c, 0xc2, 0xdf) ? 2 : between(c, 0xe0, 0xef) ? 3 : between(c, 0xf0, 0xf4) ? 4 : 1),
  singleOk: (c) => c < 0x80,
};

const sjisHead = (c: number) => between(c, 0x81, 0x9f) || between(c, 0xe0, 0xfc);
const sjisTail = (c: number) => between(c, 0x40, 0x7e) || between(c, 0x80, 0xfc);

export const CHARSETS: Record<string, Charset> = {
  utf8mb4,
  latin1: single('latin1', 8),
  binary: single('binary', 63),
  gbk: twoByte('gbk', 28, (c) => between(c, 0x81, 0xfe), (c) => between(c, 0x40, 0x7e) || between(c, 0x80, 0xfe)),
  big5: twoByte('big5', 1, (c) => between(c, 0xa1, 0xf9), (c) => between(c, 0x40, 0x7e) || between(c, 0xa1, 0xfe)),
  sjis: twoByte('sjis', 13, sjisHead, sjisTail, true),
  cp932: twoByte('cp932', 95, sjisHead, sjisTail, true),
};
export const CHARSET_NAMES = Object.keys(CHARSETS);
