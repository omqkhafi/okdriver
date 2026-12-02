// Runs the suite under Node or Bun as a small HTTP service on 127.0.0.1:<port>. Usage: <runtime> serve-node.ts <port> <label>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { calibrate, cellList, oneTime, prep, probes, retained, timed } from './lib/suite.ts';
import type { Env } from './lib/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (n: string) => new Uint8Array(fs.readFileSync(path.join(here, '..', 'kernel', n)));
const bytes = read('decode.wasm');
const planted = read('decode-planted.wasm');
let hasFunction = true;
try { new Function('return 1')(); } catch { hasFunction = false; }
const env: Env = {
  runtime: process.argv[3] ?? 'node',
  hasFunction,
  hasBuffer: typeof Buffer === 'function',
  wasm: new WebAssembly.Module(bytes as BufferSource),
  wasmPlanted: new WebAssembly.Module(planted as BufferSource),
  wasmBytes: bytes,
};
const bun = (globalThis as { Bun?: { version: string; revision: string } }).Bun;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', async () => {
    try {
      const a = body ? JSON.parse(body) : {};
      let out: unknown;
      switch (req.url) {
        case '/info': out = { runtime: env.runtime, pid: process.pid, version: bun ? `Bun ${bun.version} (${bun.revision})` : `Node ${process.version}`, v8: process.versions.v8 ?? null, jsc: bun ? 'JavaScriptCore' : null, arch: process.arch, hasFunction, hasBuffer: env.hasBuffer, cells: cellList() }; break;
        case '/probes': out = await probes(env); break;
        case '/one-time': out = oneTime(env); break;
        case '/prep': out = prep(env, a.cell); break;
        case '/calibrate': out = calibrate(env, a.cell, a.impl, a.targetMs, !!a.force); break;
        case '/run': out = timed(env, a.cell, a.impl, a.n, !!a.force); break;
        case '/retained': out = retained(env, a.cell, a.impl); break;
        default: res.writeHead(404); res.end(); return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(e instanceof Error ? e.stack ?? e.message : String(e));
    }
  });
});
server.listen(Number(process.argv[2] ?? 8800), '127.0.0.1', () => console.log('ready'));
