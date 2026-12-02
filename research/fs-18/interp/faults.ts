// RESEARCH CODE. Planted faults: deliberately wrong interpolators the fuzzer must catch, each by name. Never used for anything else.
import { Interpolator, escapeBackslash, escapeQuotes, scanPlaceholders, type Hooks, type ModeFlags, type Strategy } from './core.ts';
import type { Charset } from './charset.ts';
import type { ProfileSpec } from './core.ts';

const Q = 0x27, DQ = 0x22, BS = 0x5c;
const cat = (...p: Uint8Array[]) => { const n = p.reduce((a, x) => a + x.length, 0); const o = new Uint8Array(n); let k = 0; for (const x of p) { o.set(x, k); k += x.length; } return o; };

/** addslashes: a backslash in front of NUL, quote, double quote and backslash, byte by byte, blind to the character set. */
function addslashes(b: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (const c of b) { if (c === 0 || c === Q || c === DQ || c === BS) out.push(BS); out.push(c === 0 ? 0x30 : c); }
  return Uint8Array.from(out);
}

const doubleDq = (b: Uint8Array) => Uint8Array.from([...b].flatMap((c) => (c === DQ ? [DQ, DQ] : [c])));

export const PLANTS = ['backslash-under-no-backslash-escapes', 'addslashes-under-gbk', 'no-ansi-quotes'] as const;
export type Plant = (typeof PLANTS)[number];

export function plantedHooks(plant: Plant): Hooks {
  switch (plant) {
    case 'backslash-under-no-backslash-escapes':
      // The flag is ignored: always backslash-escape. Only the string escape is wrong; the template scanner stays correct.
      return { quote: (b, cs) => cat(Uint8Array.of(Q), escapeBackslash(b, cs), Uint8Array.of(Q)) };
    case 'addslashes-under-gbk':
      // Correct everywhere except that gbk gets the byte-wise addslashes. (A plant that were wrong on every charset would not show which check caught it.)
      return { quote: (b, cs, f) => (cs.name === 'gbk' ? cat(Uint8Array.of(Q), addslashes(b), Uint8Array.of(Q)) : cat(Uint8Array.of(Q), f.noBackslashEscapes ? escapeQuotes(b, cs) : escapeBackslash(b, cs), Uint8Array.of(Q))) };
    case 'no-ansi-quotes':
      // Strings are written with double quotes (fine until ANSI_QUOTES turns them into identifiers) and the scanner does not know the mode.
      return {
        scan: (t: Uint8Array, cs: Charset, f: ModeFlags) => scanPlaceholders(t, cs, f, { ignoreAnsi: true }),
        quote: (b, cs, f) => cat(Uint8Array.of(DQ), f.noBackslashEscapes ? doubleDq(b) : escapeBackslash(b, cs), Uint8Array.of(DQ)),
      };
  }
}
export const plantedInterpolator = (profile: ProfileSpec, plant: Plant, strategy: Strategy = 'escape') => new Interpolator(profile, strategy, plantedHooks(plant));
