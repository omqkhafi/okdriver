// Decode cost only, of work/capture.json: bun scripts/bench.ts   and   node --experimental-strip-types scripts/bench.ts
// Text includes making the string from the bytes, as a driver does. Writes results/bench.<runtime>.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { TYPES, binary, strictText } from './lib/codec.ts';

const cap = JSON.parse(readFileSync(new URL('../work/capture.json', import.meta.url), 'utf8'));
const runtime = process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`;
const utf8 = new TextDecoder();
let sink = 0;
const out: Record<string, { textNsPerRow: number[]; binaryNsPerRow: number[] }> = {};
for (const t of TYPES) {
  const enc = new TextEncoder();
  const text: Uint8Array[] = cap[t].text.map((s: string) => enc.encode(s));
  const bin: Uint8Array[] = cap[t].bin.map((s: string) => new Uint8Array(Buffer.from(s, 'base64')));
  text.forEach((b, i) => { if (strictText[t](utf8.decode(b)) !== binary[t](bin[i]!)) throw new Error(`${t} row ${i}: the two decoders disagree`); });
  const kinds = { text: () => { for (const b of text) sink += strictText[t](utf8.decode(b)).length; }, binary: () => { for (const b of bin) sink += binary[t](b).length; } };
  const time = (f: () => void, n: number) => { const s = performance.now(); for (let i = 0; i < n; i++) f(); return ((performance.now() - s) * 1e6) / (n * 1000); };
  const rounds = { text: [] as number[], binary: [] as number[] };
  for (let r = -2; r < 15; r++) {
    const order: ('text' | 'binary')[] = r & 1 ? ['binary', 'text'] : ['text', 'binary'];
    for (const k of order) { const v = time(kinds[k], 50); if (r >= 0) rounds[k].push(Math.round(v * 10) / 10); }
  }
  out[t] = { textNsPerRow: rounds.text, binaryNsPerRow: rounds.binary };
}
writeFileSync(new URL(`../results/bench.${runtime.split(' ')[0]}.json`, import.meta.url), JSON.stringify({ runtime, rows: 1000, sink: sink > 0, types: out }) + '\n');
