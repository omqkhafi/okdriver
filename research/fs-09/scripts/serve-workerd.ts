// workerd entry. Back ends are built while the module is evaluated (code generation is allowed then and refused inside a request); AOT modules are part of the bundle.
import { aot } from '../work/aot/index.mjs';
import { buildAll, buildPlanted, type Env } from './lib/suite.ts';
import { handle } from './lib/service.ts';

const canGenerate = () => { try { new Function('return 1')(); return true; } catch { return false; } };
const functionAtStart = canGenerate();
const g = globalThis as unknown as { gc?: () => void };
const env: Env = { runtime: 'workerd', aot, canGenerate, heapUsed: null, retained: null, gc: typeof g.gc === 'function' ? () => g.gc!() : null };
buildAll(env);
buildPlanted();
const info = { runtime: 'workerd', version: 'workerd', ua: navigator.userAgent, functionAtStart };

export default {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    try {
      const a = req.method === 'POST' ? await req.json() : {};
      const out = handle(env, info, url.pathname, a);
      if (out === undefined) return new Response('not found', { status: 404 });
      return Response.json(out);
    } catch (e) {
      return new Response(e instanceof Error ? (e.stack ?? e.message) : String(e), { status: 500 });
    }
  },
};
