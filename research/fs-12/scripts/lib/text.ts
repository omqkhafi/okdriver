// UTF-8 helpers shared by the W1 decoders. ignoreBOM: true because a text field that starts with U+FEFF must keep it.
export const td = new TextDecoder('utf-8', { ignoreBOM: true });

/** ASCII-only strings of up to 64 bytes through String.fromCharCode.apply on a typed-array view; anything else through TextDecoder. */
export function strFrom(buf: Uint8Array, s: number, e: number): string {
  const n = e - s;
  if (n === 0) return '';
  if (n <= 64) {
    let i = s;
    while (i < e && buf[i]! < 128) i++;
    if (i === e) return String.fromCharCode.apply(null, buf.subarray(s, e) as unknown as number[]);
  }
  return td.decode(buf.subarray(s, e));
}
/** The caller knows the bytes are ASCII (the kernel said so). */
export function strAscii(buf: Uint8Array, s: number, e: number): string {
  const n = e - s;
  if (n === 0) return '';
  if (n <= 64) return String.fromCharCode.apply(null, buf.subarray(s, e) as unknown as number[]);
  return td.decode(buf.subarray(s, e));
}
export const enc = new TextEncoder();
