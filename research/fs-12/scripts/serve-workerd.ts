// workerd entry. The WebAssembly modules are bound statically by the config (work/workerd.capnp); nothing is compiled at run time.
import wasm from '../kernel/decode.wasm';
import wasmPlanted from '../kernel/decode-planted.wasm';
import { calibrate, cellList, oneTime, prep, probes, retained, timed } from './lib/suite.ts';
import type { Env } from './lib/types.ts';

interface Body { cell: string; impl: string; targetMs: number; n: number; force?: boolean }
// workerd allows code generation while the module is being evaluated and refuses it inside a request: probe both.
let atStartup = true;
try { new Function('return 1')(); } catch { atStartup = false; }
let hasFunction = false;
const env: Env = { runtime: 'workerd', hasFunction, hasBuffer: typeof (globalThis as { Buffer?: unknown }).Buffer === 'function', wasm, wasmPlanted, wasmBytes: null };

export default {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    try { new Function('return 1')(); hasFunction = true; } catch { hasFunction = false; }
    env.hasFunction = hasFunction;
    try {
      const a = req.method === 'POST' ? (await req.json()) as Body : ({} as Body);
      let out: unknown;
      switch (url.pathname) {
        case '/info': out = { runtime: 'workerd', version: 'workerd', ua: navigator.userAgent, hasFunction, functionAtStartup: atStartup, hasBuffer: env.hasBuffer, cells: cellList() }; break;
        case '/probes': out = await probes(env); break;
        case '/one-time': out = oneTime(env); break;
        case '/prep': out = prep(env, a.cell); break;
        case '/calibrate': out = calibrate(env, a.cell, a.impl, a.targetMs, !!a['force']); break;
        case '/run': out = timed(env, a.cell, a.impl, a.n, !!a['force']); break;
        case '/retained': out = retained(env, a.cell, a.impl); break;
        default: return new Response('not found', { status: 404 });
      }
      return Response.json(out);
    } catch (e) {
      return new Response(e instanceof Error ? (e.stack ?? e.message) : String(e), { status: 500 });
    }
  },
};
