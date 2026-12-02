// RESEARCH CODE, no safety claim, never exported from src/. The shared part of the two profile interpolators: a template
// scanner, string escaping and hex literals, number and byte literals. Everything that depends on the server comes in
// through a SessionState (the tracked character set and SQL mode) and a ProfileSpec.
import { CHARSETS, type Charset } from './charset.ts';

export interface SessionState { sqlMode: string; clientCharset: string; connCharset: string }
export interface ModeFlags { noBackslashEscapes: boolean; ansiQuotes: boolean }

export interface ProfileSpec {
  readonly id: 'mysql' | 'mariadb';
  /** sql_mode tokens that imply ANSI_QUOTES when the server lists them (composite modes). */
  readonly ansiTokens: readonly string[];
  readonly charsets: ReadonlySet<string>;
}

/** Typed refusal: nothing was sent to the server. */
export class Refused extends Error {
  constructor(readonly reason: string, detail = '') { super(`refused: ${reason}${detail ? ` (${detail})` : ''}`); }
}

export type Param =
  | null | boolean | number | bigint
  | string                               // text; encoded to the client charset when that is utf8mb4, latin1 or binary
  | Uint8Array                           // bytes: always a hex literal
  | { text: Uint8Array }                 // text already in the client charset
  | { decimal: string } | { float: number } | { json: unknown } | { date: string | Uint8Array };

export function modeFlags(profile: ProfileSpec, sqlMode: string): ModeFlags {
  const tokens = sqlMode.toUpperCase().split(',').map((t) => t.trim()).filter(Boolean);
  return {
    noBackslashEscapes: tokens.includes('NO_BACKSLASH_ESCAPES'),
    ansiQuotes: tokens.includes('ANSI_QUOTES') || tokens.some((t) => profile.ansiTokens.includes(t)),
  };
}

const enc = new TextEncoder();
const ascii = (s: string) => Uint8Array.from(Buffer.from(s, 'latin1'));
const byteOf = (c: string) => c.charCodeAt(0);
const Q = byteOf("'"), DQ = byteOf('"'), BT = byteOf('`'), BS = byteOf('\\');

export function encodeText(s: string, cs: Charset): Uint8Array {
  if (cs.name === 'utf8mb4' || cs.name === 'binary') return enc.encode(s.toWellFormed());
  if (cs.name === 'latin1') {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 0xff) throw new Refused('unmappable', 'latin1'); out[i] = c; }
    return out;
  }
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0x7f) throw new Refused('string needs an encoder for ' + cs.name + '; pass { text: bytes }');
  return ascii(s);
}

// ------------------------------------------------------------------------------------------------ template scanner
/** Position of every placeholder in a template, found the way the server's lexer would skip literals, identifiers and comments. */
export function scanPlaceholders(t: Uint8Array, cs: Charset, f: ModeFlags, opts: { ignoreAnsi?: boolean } = {}): number[] {
  const out: number[] = [];
  const ansi = opts.ignoreAnsi ? false : f.ansiQuotes;
  const n = t.length;
  let i = 0;
  const quoted = (delim: number, backslash: boolean) => {
    i++; // opening delimiter
    for (;;) {
      if (i >= n) throw new Refused('template', 'unterminated literal or identifier');
      const mb = cs.multibyte ? cs.mbLen(t, i) : 0;
      if (mb) { i += mb; continue; }
      const c = t[i]!;
      if (backslash && c === BS) { i += 2; continue; }
      if (c === delim) { if (t[i + 1] === delim) { i += 2; continue; } i++; return; }
      i++;
    }
  };
  while (i < n) {
    const mb = cs.multibyte ? cs.mbLen(t, i) : 0;
    if (mb) { i += mb; continue; }
    const c = t[i]!;
    if (c === Q) quoted(Q, !f.noBackslashEscapes);
    else if (c === DQ) quoted(DQ, !f.noBackslashEscapes && !ansi);
    else if (c === BT) quoted(BT, false);
    else if (c === byteOf('#')) { while (i < n && t[i] !== 10) i++; }
    else if (c === byteOf('-') && t[i + 1] === byteOf('-') && (i + 2 >= n || t[i + 2]! <= 0x20)) { while (i < n && t[i] !== 10) i++; }
    else if (c === byteOf('/') && t[i + 1] === byteOf('*')) {
      if (t[i + 2] === byteOf('!')) throw new Refused('template', 'executable comment');
      i += 2;
      while (i < n && !(t[i] === byteOf('*') && t[i + 1] === byteOf('/'))) i++;
      if (i >= n) throw new Refused('template', 'unterminated comment');
      i += 2;
    } else if (c === byteOf('?')) { out.push(i); i++; }
    else i++;
  }
  return out;
}

/** The mode-free subset the hex strategy uses: ASCII, no backslash, no executable comment; literals end at a doubled-or-single delimiter. */
export function scanPlaceholdersModeFree(t: Uint8Array): number[] {
  for (const c of t) if (c >= 0x80 || c === BS) throw new Refused('template', 'hex strategy needs an ASCII template without backslash');
  return scanPlaceholders(t, CHARSETS.binary!, { noBackslashEscapes: true, ansiQuotes: false });
}

// ------------------------------------------------------------------------------------------------ string escaping
/** mysql_real_escape_string for backslash mode: escapes NUL, LF, CR, backslash, both quotes and 0x1a, copies valid multibyte characters, and escapes the lead byte of an incomplete one. */
export function escapeBackslash(b: Uint8Array, cs: Charset): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < b.length;) {
    const mb = cs.multibyte ? cs.mbLen(b, i) : 0;
    if (mb) { for (let k = 0; k < mb; k++) out.push(b[i + k]!); i += mb; continue; }
    const c = b[i]!;
    let esc: number | null = null;
    if (c === 0) esc = byteOf('0'); else if (c === 10) esc = byteOf('n'); else if (c === 13) esc = byteOf('r');
    else if (c === BS) esc = BS; else if (c === Q) esc = Q; else if (c === DQ) esc = DQ; else if (c === 0x1a) esc = byteOf('Z');
    else if (cs.multibyte && cs.leadLen(c) > 1) { out.push(BS, c); i++; continue; } // lead byte whose trail is invalid: do not let it join a following backslash
    if (esc !== null) out.push(BS, esc); else out.push(c);
    i++;
  }
  return Uint8Array.from(out);
}

/** For NO_BACKSLASH_ESCAPES: only the quote is special and it is doubled. */
export function escapeQuotes(b: Uint8Array, cs: Charset): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < b.length;) {
    const mb = cs.multibyte ? cs.mbLen(b, i) : 0;
    if (mb) { for (let k = 0; k < mb; k++) out.push(b[i + k]!); i += mb; continue; }
    const c = b[i]!;
    if (c === Q) out.push(Q, Q); else out.push(c);
    i++;
  }
  return Uint8Array.from(out);
}

/** True when every byte is a single-byte character or part of a valid multibyte character of the charset. */
export function wellFormed(b: Uint8Array, cs: Charset): boolean {
  if (!cs.multibyte) return true;
  for (let i = 0; i < b.length;) {
    const mb = cs.mbLen(b, i);
    if (mb) { i += mb; continue; }
    if (!cs.singleOk(b[i]!)) return false; // a lead byte without a valid trail, or a byte that is no character of the set
    i++;
  }
  return true;
}
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex').toUpperCase();
const jsonAscii = (v: unknown) => JSON.stringify(v).replace(/[\u007f-￿]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));

// ------------------------------------------------------------------------------------------------ the interpolator
export type Strategy = 'escape' | 'hex';
/** Hooks the planted faults replace. A correct interpolator uses the defaults. */
export interface Hooks {
  scan?(t: Uint8Array, cs: Charset, f: ModeFlags): number[];
  /** Quoted literal (with delimiters) for text bytes in the client charset. */
  quote?(b: Uint8Array, cs: Charset, f: ModeFlags): Uint8Array;
}
const cat = (...p: Uint8Array[]) => { const n = p.reduce((a, x) => a + x.length, 0); const o = new Uint8Array(n); let k = 0; for (const x of p) { o.set(x, k); k += x.length; } return o; };

export function quoteEscape(b: Uint8Array, cs: Charset, f: ModeFlags): Uint8Array {
  return cat(Uint8Array.of(Q), f.noBackslashEscapes ? escapeQuotes(b, cs) : escapeBackslash(b, cs), Uint8Array.of(Q));
}
export function quoteHex(b: Uint8Array, cs: Charset): Uint8Array {
  return ascii(`_${cs.name} X'${hex(b)}'`);
}

export class Interpolator {
  constructor(readonly profile: ProfileSpec, readonly strategy: Strategy, readonly hooks: Hooks = {}) {}

  /** Build the statement bytes, in the session's client charset. Throws Refused instead of guessing. */
  interpolate(template: string | Uint8Array, params: readonly Param[], state: SessionState): Uint8Array {
    if (!this.profile.charsets.has(state.clientCharset)) throw new Refused('unknown client charset', state.clientCharset);
    const cs = CHARSETS[state.clientCharset];
    if (!cs) throw new Refused('unknown client charset', state.clientCharset);
    const flags = modeFlags(this.profile, state.sqlMode);
    const t = typeof template === 'string' ? encodeText(template, cs) : template;
    const spots = this.strategy === 'hex' ? scanPlaceholdersModeFree(t) : (this.hooks.scan ?? scanPlaceholders)(t, cs, flags);
    if (spots.length !== params.length) throw new Refused('placeholder count', `${spots.length} placeholders, ${params.length} parameters`);
    const parts: Uint8Array[] = [];
    let at = 0;
    spots.forEach((pos, k) => {
      parts.push(t.subarray(at, pos));
      let lit = this.literal(params[k]!, cs, flags);
      const prev = parts.length ? lastByte(parts) : undefined;
      if ((lit[0] === byteOf('-') || lit[0] === byteOf('+')) && (prev === byteOf('-') || prev === byteOf('+'))) lit = cat(ascii('('), lit, ascii(')'));
      parts.push(lit);
      at = pos + 1;
    });
    parts.push(t.subarray(at));
    return cat(...parts);
  }

  private text(b: Uint8Array, cs: Charset, f: ModeFlags): Uint8Array {
    if (this.strategy === 'hex') { if (!wellFormed(b, cs)) throw new Refused('ill-formed text', cs.name); return quoteHex(b, cs); }
    return (this.hooks.quote ?? quoteEscape)(b, cs, f);
  }

  private literal(p: Param, cs: Charset, f: ModeFlags): Uint8Array {
    if (p === null) return ascii('NULL');
    switch (typeof p) {
      case 'boolean': return ascii(p ? '1' : '0');
      case 'bigint':
        if (p < -(2n ** 63n) || p > 2n ** 64n - 1n) throw new Refused('integer out of range');
        return ascii(p.toString());
      case 'number':
        if (!Number.isFinite(p)) throw new Refused('non-finite number');
        if (Number.isInteger(p)) { if (!Number.isSafeInteger(p)) throw new Refused('unsafe integer; pass a bigint'); return ascii(String(p === 0 ? 0 : p)); }
        return ascii(p.toExponential());
      case 'string': return this.text(encodeText(p, cs), cs, f);
      case 'object': break;
      default: throw new Refused('unsupported parameter type', typeof p);
    }
    if (p instanceof Uint8Array) return ascii(`X'${hex(p)}'`);
    if ('text' in p) return this.text(p.text, cs, f);
    if ('decimal' in p) {
      if (typeof p.decimal !== 'string' || !/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(p.decimal) || p.decimal.replace(/\D/g, '').length > 65) throw new Refused('invalid decimal');
      return cat(Uint8Array.of(Q), ascii(p.decimal), Uint8Array.of(Q)); // quoted: server-side binding sends decimals as strings; the regex above leaves nothing to escape
    }
    if ('float' in p) {
      if (typeof p.float !== 'number' || !Number.isFinite(p.float)) throw new Refused('non-finite float');
      return ascii(Object.is(p.float, -0) ? '-0e0' : p.float.toExponential());
    }
    if ('json' in p) return this.text(ascii(jsonAscii(p.json)), cs, f);
    if ('date' in p) return this.text(typeof p.date === 'string' ? encodeText(p.date, cs) : p.date, cs, f);
    throw new Refused('unsupported parameter');
  }
}
const lastByte = (parts: Uint8Array[]): number | undefined => { for (let i = parts.length - 1; i >= 0; i--) if (parts[i]!.length) return parts[i]![parts[i]!.length - 1]; return undefined; };
