// Runs one core against the oracle on the whole corpus with every fragmentation split. No node: imports, so it also runs inside workerd.
import type { Case } from './corpus.ts';
import { RecordingSink } from './sinks.ts';
import { splitAt, randomChunks, classesOf } from './chunking.ts';
import type { CoreCtor } from './events.ts';

// A convenience digest (the exact comparison against the oracle is `same`): long events are hashed by length, head and tail.
const fnv = (h: number, s: string): number => {
  const n = s.length;
  const step = (c: number): void => { h = Math.imul(h ^ c, 16777619) >>> 0; };
  if (n <= 256) for (let i = 0; i < n; i++) step(s.charCodeAt(i));
  else { step(n); for (let i = 0; i < 128; i++) { step(s.charCodeAt(i)); step(s.charCodeAt(n - 1 - i)); } }
  step(10);
  return h;
};
interface Run { events: string[]; error: string | null; mid: boolean }
const feed = (Core: CoreCtor, chunks: Uint8Array[]): Run => {
  const sink = new RecordingSink();
  const core = new Core(sink);
  let error: string | null = null;
  try { for (const c of chunks) core.push(c); } catch (e) { error = e instanceof Error ? e.message : String(e); }
  return { events: sink.log, error, mid: core.midMessage };
};
const same = (a: string[], b: string[]): boolean => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

interface Mode { runs: number; mismatches: number }
interface First { case: string; mode: string; at: string; expectedEvents: number; gotEvents: number; firstDiff: string; error: string | null }
export const evaluate = (Core: CoreCtor, corpus: Case[], entry: { id: string; kind: string; path: string }) => {
  const modes: Record<string, Mode> = {};
  const classCaught: Record<string, { runs: number; mismatches: number }> = {};
  const perCase: Record<string, { runs: number; mismatches: number }> = {};
  let first: First | null = null;
  let sig = 2166136261, oracleSig = 2166136261;
  const check = (c: Case, mode: string, at: string, chunks: Uint8Array[], classes?: string[]): void => {
    const r = feed(Core, chunks);
    const exp = c.enc.events;
    const ok = same(r.events, exp) && r.error === c.enc.error && (c.enc.error !== null || !r.mid);
    for (const e of r.events) sig = fnv(sig, e);
    sig = fnv(sig, `|${r.error ?? ''}`);
    for (const e of exp) oracleSig = fnv(oracleSig, e);
    oracleSig = fnv(oracleSig, `|${c.enc.error ?? ''}`);
    const m = (modes[mode] ??= { runs: 0, mismatches: 0 });
    const pc = (perCase[c.name] ??= { runs: 0, mismatches: 0 });
    m.runs++; pc.runs++;
    for (const k of classes ?? []) (classCaught[k] ??= { runs: 0, mismatches: 0 }).runs++;
    if (!ok) {
      m.mismatches++; pc.mismatches++;
      for (const k of classes ?? []) classCaught[k]!.mismatches++;
      if (first === null) {
        let i = 0; while (i < exp.length && i < r.events.length && exp[i] === r.events[i]) i++;
        first = { case: c.name, mode, at, expectedEvents: exp.length, gotEvents: r.events.length, firstDiff: `#${i} expected ${JSON.stringify(exp[i] ?? null)} got ${JSON.stringify(r.events[i] ?? null)}`, error: r.error };
      }
    }
  };
  const classCovered: Record<string, number> = {};
  for (const c of corpus) {
    const b = c.enc.bytes;
    check(c, 'whole', 'one chunk', [b]);
    // every single split (large cases: a stride plus every offset within 7 bytes of a frame start)
    const offs: number[] = [];
    for (let s = 1; s < b.length; s++) offs.push(s);
    const chosen = c.sampleStep ? offs.filter((s) => s % c.sampleStep! === 0 || c.enc.starts.some((st) => Math.abs(st - s) <= 7)) : offs;
    for (const s of chosen) {
      const cl = classesOf(s, c.enc.starts, c.enc.inner);
      for (const k of cl) classCovered[k] = (classCovered[k] ?? 0) + 1;
      check(c, 'single-split', `offset ${s}`, splitAt(b, [s]), cl);
    }
    if (b.length <= 20000) check(c, 'bytewise', 'one byte per chunk', splitAt(b, offs));
    if (c.pairs) for (let i = 1; i < b.length; i++) for (let j = i + 1; j < b.length; j++) check(c, 'pairs', `offsets ${i},${j}`, splitAt(b, [i, j]));
    const seeds = c.sampleStep ? 20 : 300;
    for (let k = 0; k < seeds; k++) check(c, 'random', `seed ${k}`, randomChunks(b, 1000 + k, c.sampleStep ? 9000 : 64));
  }
  const total = Object.values(modes).reduce((a, m) => ({ runs: a.runs + m.runs, mismatches: a.mismatches + m.mismatches }), { runs: 0, mismatches: 0 });
  return { core: entry.id, kind: entry.kind, path: entry.path, total, modes, perCase, classCaught, signature: sig.toString(16), oracleSignature: oracleSig.toString(16), firstMismatch: first, classCovered };
};

