// Drives one runtime through the frozen measurement plan of rules.json. One host (process or workerd server) per core, kept alive for a whole
// epoch; samples are interleaved across cores, with the order rotated. Epochs start fresh hosts, so JIT-state differences between processes
// are sampled too. usage: node scripts/bench-driver.ts --runtime node|bun|workerd [--alloc-only] [--pilot --epochs n --rounds n --ms n --warm-ms n --out file]
// --alloc-only runs the allocation phase alone (rules v2 amended only the allocation plant) and writes results/alloc-<runtime>.json
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { prng } from '../lib/prng.ts';
import { ROOT, startHost, type Host, type Runtime } from './lib/targets.ts';

const arg = (n: string): string | undefined => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const rt = arg('--runtime') as Runtime;
const rulesText = readFileSync(join(ROOT, 'rules.json'), 'utf8');
const rules = JSON.parse(rulesText);
const pilot = process.argv.includes('--pilot');
const allocOnly = process.argv.includes('--alloc-only');
const m = rules.measurement;
const P = pilot
  ? { epochs: Number(arg('--epochs')), rounds: Number(arg('--rounds')), ms: Number(arg('--ms')), warmMs: Number(arg('--warm-ms')) }
  : { epochs: m.epochs as number, rounds: m.roundsPerEpoch as number, ms: m.sampleMs as number, warmMs: m.warmMs as number };
const out = pilot ? arg('--out')! : join(ROOT, 'results', `bench-${rt}.json`);
const CORES: string[] = m.timedCores;
const CELLS: string[] = m.cells;
const startedAt = new Date().toISOString();
if (!pilot && Date.parse(startedAt) < Date.parse(rules.frozenAt)) throw new Error('refusing: this run would start before rules.json was frozen');

const samples: Record<string, Record<string, number[][]>> = {};
const wall: Record<string, Record<string, number[][]>> = {};
const verify: Record<string, Record<string, { events: number; sum: number }>> = {};
const firstPass: Record<string, number[]> = {};   // the very first pass of a fresh host through the first cell (cold code), reported only
for (const k of CORES) firstPass[k] = [];
for (const c of CELLS) { samples[c] = {}; wall[c] = {}; verify[c] = {}; for (const k of CORES) { samples[c]![k] = []; wall[c]![k] = []; } }
let info: any = null;
const log = (s: string): void => console.error(`[${rt}] ${s}`);

for (let e = 0; e < (allocOnly ? 0 : P.epochs); e++) {
  const hosts = new Map<string, Host>();
  // hosts start in a shuffled order (seeded by the epoch), so a slot effect cannot sit on one core
  const order = [...CORES];
  const rnd = prng(1000 + e);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j]!, order[i]!]; }
  for (const k of order) hosts.set(k, await startHost(rt, k));
  info ??= await hosts.get('hand')!.call({ cmd: 'info' });
  for (const k of CORES) firstPass[k]!.push((await hosts.get(k)!.call({ cmd: 'sample', cell: CELLS[0], ms: 0 })).ns);
  for (const c of CELLS) {
    for (const k of CORES) {
      const v = await hosts.get(k)!.call({ cmd: 'verify', cell: c });
      if (e === 0) verify[c]![k] = { events: v.events, sum: v.sum };
      await hosts.get(k)!.call({ cmd: 'sample', cell: c, ms: P.warmMs });
    }
    for (const k of CORES) { samples[c]![k]!.push([]); wall[c]![k]!.push([]); }
  }
  for (let r = 0; r < P.rounds; r++) {
    for (let ci = 0; ci < CELLS.length; ci++) {
      const c = CELLS[ci]!;
      for (let j = 0; j < CORES.length; j++) {
        const k = CORES[(j + r + ci + e) % CORES.length]!;
        const t0 = performance.now();
        const s = await hosts.get(k)!.call({ cmd: 'sample', cell: c, ms: P.ms });
        const w = performance.now() - t0;
        samples[c]![k]![e]!.push(s.ns);
        wall[c]![k]![e]!.push(w);
      }
    }
  }
  for (const h of hosts.values()) await h.stop();
  log(`epoch ${e + 1}/${P.epochs} done`);
}

// allocation (node only: the only runtime here with a heap counter that sees allocation) and API-call counts (every runtime)
const alloc: Record<string, Record<string, unknown>> = {};
const api: Record<string, Record<string, unknown>> = {};
for (const k of m.allocCores as string[]) {
  const h = await startHost(rt, k, 'alloc');
  for (const c of CELLS) {
    if (rt === 'node') (alloc[c] ??= {})[k] = await h.call({ cmd: 'alloc', cell: c, repeats: m.allocRepeats });
    (api[c] ??= {})[k] = await h.call({ cmd: 'api', cell: c });
  }
  if (allocOnly && info === null) info = await h.call({ cmd: 'info' });
  await h.stop();
}

const sha = createHash('sha256').update(rulesText).digest('hex');
if (allocOnly) {
  const doc = { rulesSha256: sha, startedAt, finishedAt: new Date().toISOString(), runtime: { name: rt, version: info?.version ?? process.version, memoryCounter: true }, params: { repeats: m.allocRepeats as number }, alloc, api };
  const o = join(ROOT, 'results', `alloc-${rt}.json`);
  writeFileSync(o, JSON.stringify(doc));
  log(`wrote ${o}`);
  process.exit(0);
}
const outDoc = {
  rulesSha256: sha, rulesFrozenAt: rules.frozenAt, startedAt, finishedAt: new Date().toISOString(),
  runtime: { name: rt, version: info.version ?? (rt === 'workerd' ? 'workerd 2026-11-18 (npm 1.20261118.1)' : ''), memoryCounter: info.memory },
  host: { cpuModel: cpus()[0]?.model, logicalCpus: cpus().length, pinnedTo: process.env.FS13_CPUS ?? '1,2', driver: `node ${process.version}` },
  params: P, cells: info.cells, cores: CORES, verify, samples, wall, firstPass, alloc, api,
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(outDoc));
log(`wrote ${out}`);
