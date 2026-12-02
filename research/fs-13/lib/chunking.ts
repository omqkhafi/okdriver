import { prng, int } from './prng.ts';

export const splitAt = (b: Uint8Array, offsets: number[]): Uint8Array[] => {
  const out: Uint8Array[] = [];
  let p = 0;
  for (const o of offsets) { out.push(b.slice(p, o)); p = o; }
  out.push(b.slice(p));
  return out;
};
/** Random chunking including empty chunks. */
export const randomChunks = (b: Uint8Array, seed: number, maxChunk: number): Uint8Array[] => {
  const r = prng(seed);
  const out: Uint8Array[] = [];
  for (let o = 0; o < b.length;) {
    const n = r() < 0.08 ? 0 : Math.min(int(r, 1, maxChunk), b.length - o);
    out.push(b.slice(o, o + n)); o += n;
  }
  return out;
};

/** Boundary classes of a split offset, from the oracle's frame table. */
export const classesOf = (s: number, starts: number[], inner: { name: string; at: number }[][]): string[] => {
  let f = 0;
  while (f + 2 < starts.length && starts[f + 1]! <= s) f++;
  const fs = starts[f]!, len = starts[f + 1]! - fs, rel = s - fs;
  const names: string[] = [];
  if (rel === 0) names.push('frame-start');
  else if (rel === 1) names.push('after-tag');
  else if (rel >= 2 && rel <= 4) names.push(`in-length-${rel - 1}`);
  else if (rel === 5) names.push('body-start');
  else if (rel === len - 1) names.push('last-body-byte');
  else names.push('body-interior');
  for (const i of inner[f] ?? []) if (i.at === rel) names.push(i.name);
  return names;
};
export const REQUIRED_CLASSES = [
  'frame-start', 'after-tag', 'in-length-1', 'in-length-2', 'in-length-3', 'body-start', 'body-interior', 'last-body-byte',
  'in-column-count', 'in-column-length', 'column-start', 'in-column-data', 'column-end', 'in-cstring', 'cstring-end', 'in-fixed-field', 'after-field-code',
] as const;
