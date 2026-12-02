// Request handler for the workerd host: one worker per core. The driver times requests only for the slope check; the samples themselves
// are timed inside the worker with performance.now(), which advances in this workerd (checked in the README against the driver's clock).
import { createBench } from '../lib/bench.ts';
import type { CoreCtor } from '../lib/events.ts';

export const worker = (Core: CoreCtor) => {
  const bench = createBench(Core, null);
  return {
    async fetch(req: Request): Promise<Response> {
      const u = new URL(req.url);
      const cell = u.searchParams.get('cell') ?? '';
      let res: unknown;
      switch (u.pathname) {
        case '/health': res = { ok: true }; break;
        case '/info': res = { runtime: 'workerd', cells: bench.cells, memory: false }; break;
        case '/verify': res = bench.verify(cell); break;
        case '/sample': res = bench.sample(cell, Number(u.searchParams.get('ms'))); break;
        case '/api': res = bench.apiCounts(cell); break;
        case '/clock': { const n = Number(u.searchParams.get('n')); const t0 = performance.now(); let x = 0; for (let i = 0; i < n; i++) x = (x + i) | 0; res = { inside: performance.now() - t0, x }; break; }
        default: return new Response('not found', { status: 404 });
      }
      return new Response(JSON.stringify(res), { headers: { 'content-type': 'application/json' } });
    },
  };
};
