import type { Events } from './events.ts';

const H = Array.from({ length: 256 }, (_, i) => (i + 256).toString(16).slice(1));
const hex = (b: Uint8Array, off: number, len: number): string => {
  if (len < 0) return 'NULL';
  let s = '';
  for (let i = 0; i < len; i++) s += H[b[off + i]!]!;
  return s;
};
const fmt = (name: string, ...args: (number | string)[]): string => args.length === 0 ? name : `${name} ${args.map((a) => typeof a === 'string' ? JSON.stringify(a) : String(a)).join(' ')}`;
export { fmt, hex };

/** Canonical text of every event. Bytes are copied out as hex, so the lifetime rule holds. */
export class RecordingSink implements Events {
  readonly log: string[] = [];
  authenticationOk(): void { this.log.push(fmt('authenticationOk')); }
  authenticationCleartextPassword(): void { this.log.push(fmt('authenticationCleartextPassword')); }
  authenticationMD5Password(b: Uint8Array, o: number, n: number): void { this.log.push(fmt('authenticationMD5Password', hex(b, o, n))); }
  authenticationSASL(): void { this.log.push(fmt('authenticationSASL')); }
  authenticationSASLMechanism(m: string): void { this.log.push(fmt('authenticationSASLMechanism', m)); }
  authenticationSASLContinue(b: Uint8Array, o: number, n: number): void { this.log.push(fmt('authenticationSASLContinue', hex(b, o, n))); }
  authenticationSASLFinal(b: Uint8Array, o: number, n: number): void { this.log.push(fmt('authenticationSASLFinal', hex(b, o, n))); }
  authenticationUnknown(c: number, b: Uint8Array, o: number, n: number): void { this.log.push(fmt('authenticationUnknown', c, hex(b, o, n))); }
  parameterStatus(k: string, v: string): void { this.log.push(fmt('parameterStatus', k, v)); }
  backendKeyData(p: number, s: number): void { this.log.push(fmt('backendKeyData', p, s)); }
  readyForQuery(s: number): void { this.log.push(fmt('readyForQuery', s)); }
  rowDescription(n: number): void { this.log.push(fmt('rowDescription', n)); }
  rowDescriptionField(a: string, b: number, c: number, d: number, e: number, f: number, g: number): void { this.log.push(fmt('rowDescriptionField', a, b, c, d, e, f, g)); }
  dataRow(n: number): void { this.log.push(fmt('dataRow', n)); }
  dataRowColumn(b: Uint8Array, o: number, n: number): void { this.log.push(fmt('dataRowColumn', n, hex(b, o, n))); }
  commandComplete(t: string): void { this.log.push(fmt('commandComplete', t)); }
  errorResponse(): void { this.log.push(fmt('errorResponse')); }
  errorResponseField(c: number, v: string): void { this.log.push(fmt('errorResponseField', c, v)); }
  noticeResponse(): void { this.log.push(fmt('noticeResponse')); }
  noticeResponseField(c: number, v: string): void { this.log.push(fmt('noticeResponseField', c, v)); }
  parseComplete(): void { this.log.push(fmt('parseComplete')); }
  bindComplete(): void { this.log.push(fmt('bindComplete')); }
  unknownMessage(t: number, b: Uint8Array, o: number, n: number): void { this.log.push(fmt('unknownMessage', t, hex(b, o, n))); }
}

/**
 * The sink the benchmark uses: it consumes every value in a cheap, allocation-free way (so a core cannot skip decoding and still look
 * fast) and keeps one number that has to be equal for every core on the same stream.
 */
export class CountingSink implements Events {
  sum = 0;
  events = 0;
  authenticationOk(): void { this.events++; this.sum = (this.sum + 1) | 0; }
  authenticationCleartextPassword(): void { this.events++; this.sum = (this.sum + 2) | 0; }
  authenticationMD5Password(b: Uint8Array, o: number, n: number): void { this.events++; this.sum = (this.sum + b[o]! + n) | 0; }
  authenticationSASL(): void { this.events++; this.sum = (this.sum + 3) | 0; }
  authenticationSASLMechanism(m: string): void { this.events++; this.sum = (this.sum + m.length) | 0; }
  authenticationSASLContinue(b: Uint8Array, o: number, n: number): void { this.events++; this.sum = (this.sum + b[o]! + n) | 0; }
  authenticationSASLFinal(b: Uint8Array, o: number, n: number): void { this.events++; this.sum = (this.sum + b[o]! + n) | 0; }
  authenticationUnknown(c: number, b: Uint8Array, o: number, n: number): void { this.events++; this.sum = (this.sum + c + n + (n > 0 ? b[o]! : 0)) | 0; }
  parameterStatus(k: string, v: string): void { this.events++; this.sum = (this.sum + k.length + v.length * 3) | 0; }
  backendKeyData(p: number, s: number): void { this.events++; this.sum = (this.sum + p + s) | 0; }
  readyForQuery(s: number): void { this.events++; this.sum = (this.sum + s) | 0; }
  rowDescription(n: number): void { this.events++; this.sum = (this.sum + n) | 0; }
  rowDescriptionField(a: string, b: number, c: number, d: number, e: number, f: number, g: number): void { this.events++; this.sum = (this.sum + a.length + b + c + d + e + f + g) | 0; }
  dataRow(n: number): void { this.events++; this.sum = (this.sum + n) | 0; }
  dataRowColumn(b: Uint8Array, o: number, n: number): void { this.events++; this.sum = (this.sum + n + (n > 0 ? b[o]! + b[o + n - 1]! : 0)) | 0; }
  commandComplete(t: string): void { this.events++; this.sum = (this.sum + t.length) | 0; }
  errorResponse(): void { this.events++; this.sum = (this.sum + 5) | 0; }
  errorResponseField(c: number, v: string): void { this.events++; this.sum = (this.sum + c + v.length) | 0; }
  noticeResponse(): void { this.events++; this.sum = (this.sum + 7) | 0; }
  noticeResponseField(c: number, v: string): void { this.events++; this.sum = (this.sum + c + v.length) | 0; }
  parseComplete(): void { this.events++; this.sum = (this.sum + 11) | 0; }
  bindComplete(): void { this.events++; this.sum = (this.sum + 13) | 0; }
  unknownMessage(t: number, b: Uint8Array, o: number, n: number): void { this.events++; this.sum = (this.sum + t + n + (n > 0 ? b[o]! : 0)) | 0; }
}
