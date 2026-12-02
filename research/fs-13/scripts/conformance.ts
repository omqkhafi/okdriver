// Correctness first: every core against the oracle on the whole corpus, with every fragmentation split.
// usage: node scripts/conformance.ts [--cores id,id] [--out file]   (no --cores: every core in lib/registry.ts)
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORES } from '../lib/registry.ts';
import { evaluate } from '../lib/conformance.ts';
import { buildCorpus } from '../lib/corpus.ts';
import { REQUIRED_CLASSES } from '../lib/chunking.ts';
import type { CoreCtor } from '../lib/events.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n: string): string | undefined => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };

const corpus = buildCorpus();
const want = arg('--cores')?.split(',');
const entries = CORES.filter((c) => !want || want.includes(c.id));
const results: ReturnType<typeof evaluate>[] = [];
for (const e of entries) {
  const t0 = Date.now();
  const Core = (await import(join(root, e.path))).Core as CoreCtor;
  const r = evaluate(Core, corpus, e);
  results.push(r);
  console.log(`${e.id.padEnd(34)} runs ${String(r.total.runs).padStart(8)}  mismatches ${String(r.total.mismatches).padStart(8)}  sig ${r.signature}${r.signature === r.oracleSignature ? ' = oracle' : ''}  ${Date.now() - t0} ms`);
}
const missing = REQUIRED_CLASSES.filter((k) => !(results[0]?.classCovered[k]));
console.log('classes not covered by the single-split enumeration:', missing.length ? missing.join(', ') : 'none');
const out = arg('--out');
if (out) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({
    runtime: { name: process.versions.bun ? 'bun' : 'node', version: process.versions.bun ?? process.version },
    corpus: corpus.map((c) => ({ name: c.name, bytes: c.enc.bytes.length, messages: c.enc.starts.length - 1, events: c.enc.events.length, expectedError: c.enc.error })),
    requiredClasses: REQUIRED_CLASSES, results,
  }, null, 1));
}
