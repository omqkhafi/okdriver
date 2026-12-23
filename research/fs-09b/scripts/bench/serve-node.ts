// The suite under Node or Bun as an HTTP service on 127.0.0.1. Usage: <runtime> serve-node.ts <port>
import http from 'node:http';
import { build, handle } from './suite.ts';

build(); // every plan, both back ends, at start
const bun = (globalThis as { Bun?: { version: string; revision: string } }).Bun;
const info = { version: bun ? `Bun ${bun.version} (${bun.revision})` : `Node ${process.version}` };
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    try {
      const out = handle(req.url!, body ? JSON.parse(body) : {}, info);
      res.writeHead(out === undefined ? 404 : 200, { 'content-type': 'application/json' });
      res.end(out === undefined ? '' : JSON.stringify(out));
    } catch (e) {
      res.writeHead(500);
      res.end(e instanceof Error ? (e.stack ?? e.message) : String(e));
    }
  });
}).listen(Number(process.argv[2]), '127.0.0.1');
