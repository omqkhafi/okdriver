// One benchmark process hosting one core (node or bun). Reads one JSON command per line on stdin, answers one JSON line on stdout.
// node flags (set by the driver): --expose-gc --min-semi-space-size=64 --max-semi-space-size=64  (so one pass never triggers a scavenge)
import { createInterface } from 'node:readline';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBench, type Memory } from '../lib/bench.ts';
import type { CoreCtor } from '../lib/events.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const corePath = process.argv[2]!;
const Core = (await import(join(root, corePath))).Core as CoreCtor;

let mem: Memory | null = null;
const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined';
// Bun: no heap counter sees allocation between collections (probe in the README), so mem stays null and `alloc` answers null.
if (!isBun && typeof (globalThis as { gc?: unknown }).gc === 'function') {
  const { PerformanceObserver } = await import('node:perf_hooks');
  const obs = new PerformanceObserver(() => {});
  obs.observe({ entryTypes: ['gc'] });
  const gc = (globalThis as unknown as { gc(): void }).gc;
  mem = { settle: () => { gc(); gc(); obs.takeRecords(); }, used: () => process.memoryUsage().heapUsed, collections: () => obs.takeRecords().length };
}
const bench = createBench(Core, mem);
const rl = createInterface({ input: process.stdin });
for await (const line of rl) {
  const cmd = JSON.parse(line) as { cmd: string; cell?: string; ms?: number; repeats?: number };
  let res: unknown;
  switch (cmd.cmd) {
    case 'info': res = { runtime: isBun ? 'bun' : 'node', version: isBun ? (globalThis as unknown as { Bun: { version: string; revision: string } }).Bun.version + '+' + (globalThis as unknown as { Bun: { revision: string } }).Bun.revision.slice(0, 9) : process.version, cells: bench.cells, memory: mem !== null }; break;
    case 'verify': res = bench.verify(cmd.cell!); break;
    case 'sample': res = bench.sample(cmd.cell!, cmd.ms!); break;
    case 'api': res = bench.apiCounts(cmd.cell!); break;
    case 'alloc': res = bench.alloc(cmd.cell!, cmd.repeats ?? 5); break;
    case 'exit': process.exit(0);
  }
  process.stdout.write(JSON.stringify(res) + '\n');
}
