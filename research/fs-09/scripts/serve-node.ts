// Runs the suite under Node or Bun as a small HTTP service on 127.0.0.1:<port>. Usage: <runtime> serve-node.ts <port> <label>
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAll, buildPlanted, type Env } from './lib/suite.ts';
import { handle } from './lib/service.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const bun = (globalThis as { Bun?: { version: string; revision: string; gc: (f: boolean) => void } }).Bun;
const { aot } = await import(path.join(here, '..', 'work', 'aot', 'index.mjs'));
const canGenerate = () => { try { new Function('return 1')(); return true; } catch { return false; } };
const jsc = bun ? await import('bun:jsc') : null;
const env: Env = {
  runtime: process.argv[3] ?? 'node', aot, canGenerate,
  heapUsed: bun ? null : () => process.memoryUsage().heapUsed,
  retained: jsc ? () => jsc.heapSize() : null,
  gc: bun ? () => bun.gc(true) : typeof (globalThis as { gc?: unknown }).gc === 'function' ? () => (globalThis as unknown as { gc: () => void }).gc() : null,
};
buildAll(env);
buildPlanted(); // every back end for every plan, at start
const info = { runtime: env.runtime, pid: process.pid, version: bun ? `Bun ${bun.version} (${bun.revision})` : `Node ${process.version}`, v8: process.versions.v8 ?? null, jsc: bun ? 'JavaScriptCore' : null, arch: process.arch, functionAtStart: canGenerate() };
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    try {
      const out = handle(env, info, req.url!, body ? JSON.parse(body) : {});
      if (out === undefined) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(e instanceof Error ? e.stack ?? e.message : String(e));
    }
  });
});
server.listen(Number(process.argv[2] ?? 8800), '127.0.0.1', () => console.log('ready'));
