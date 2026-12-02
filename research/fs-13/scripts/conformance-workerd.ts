// The same correctness run inside workerd: one worker holding every core, one request per core. usage: node scripts/conformance-workerd.ts
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { CORES } from '../lib/registry.ts';
import { REQUIRED_CLASSES } from '../lib/chunking.ts';
import { buildCorpus } from '../lib/corpus.ts';
import { ROOT, startWorkerd } from './lib/targets.ts';

const imports = CORES.map((c, i) => `import { Core as C${i} } from ${JSON.stringify(join(ROOT, c.path))};`).join('\n');
const table = CORES.map((c, i) => `  ${JSON.stringify(c.id)}: { Core: C${i}, entry: ${JSON.stringify({ id: c.id, kind: c.kind, path: c.path })} },`).join('\n');
const src = `${imports}
import { evaluate } from ${JSON.stringify(join(ROOT, 'lib/conformance.ts'))};
import { buildCorpus } from ${JSON.stringify(join(ROOT, 'lib/corpus.ts'))};
const CORES = {\n${table}\n};
const corpus = buildCorpus();
export default { async fetch(req: Request): Promise<Response> {
  const u = new URL(req.url);
  if (u.pathname === '/health') return new Response('ok');
  const c = (CORES as Record<string, any>)[u.searchParams.get('core') ?? ''];
  if (!c) return new Response('no core', { status: 404 });
  return new Response(JSON.stringify(evaluate(c.Core, corpus, c.entry)), { headers: { 'content-type': 'application/json' } });
} };
`;
const host = await startWorkerd('conformance', src);
const corpus = buildCorpus();
const results = [];
for (const c of CORES) {
  const t0 = Date.now();
  const r = await host.call({ cmd: '', core: c.id }).catch(() => null);
  if (!r) throw new Error('no answer for ' + c.id);
  results.push(r);
  console.log(`${c.id.padEnd(34)} runs ${String(r.total.runs).padStart(8)}  mismatches ${String(r.total.mismatches).padStart(8)}  sig ${r.signature}${r.signature === r.oracleSignature ? ' = oracle' : ''}  ${Date.now() - t0} ms`);
}
await host.stop();
mkdirSync(join(ROOT, 'results'), { recursive: true });
writeFileSync(join(ROOT, 'results/conformance-workerd.json'), JSON.stringify({
  runtime: { name: 'workerd', version: 'workerd 2026-11-18 (npm 1.20261118.1)' },
  corpus: corpus.map((c) => ({ name: c.name, bytes: c.enc.bytes.length, messages: c.enc.starts.length - 1, events: c.enc.events.length, expectedError: c.enc.error })),
  requiredClasses: REQUIRED_CLASSES, results,
}, null, 1));
