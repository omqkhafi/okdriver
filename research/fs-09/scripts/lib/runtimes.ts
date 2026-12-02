// Starts one runtime's service pinned to cores 2 and 3 (the driver runs on core 0) and talks to it over HTTP on loopback.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.join(here, '..', '..');
export const work = path.join(root, 'work');
export type Rt = 'node24' | 'bun' | 'workerd' | 'node22';
export const RUNTIMES: Rt[] = ['node24', 'bun', 'workerd'];
export const PORT: Record<Rt, number> = { node22: 8820, node24: 8821, bun: 8822, workerd: 8823 };
export const bins: Record<Rt, string> = {
  node22: process.execPath,
  node24: path.join(work, 'rt/node_modules/node-linux-x64/bin/node'),
  bun: path.join(work, 'rt/node_modules/@oven/bun-linux-x64/bin/bun'),
  workerd: path.join(root, '../../node_modules/.bin/workerd'),
};
export interface StartOpts { cores?: string; nodeFlags?: string[]; v8Flags?: string[]; env?: Record<string, string>; log?: (line: string) => void }
export interface Server { child: ChildProcess; pid: number; rt: Rt; stop: () => void; call: <T>(p: string, body?: unknown) => Promise<T>; log: string[] }

export async function start(rt: Rt, o: StartOpts = {}): Promise<Server> {
  const port = PORT[rt];
  const env = { ...process.env, ...(o.env ?? {}) } as Record<string, string>;
  delete env['BUN_OPTIONS']; delete env['NODE_OPTIONS'];
  const cores = o.cores ?? '2,3';
  const lines: string[] = [];
  let child: ChildProcess;
  if (rt === 'workerd') {
    const dir = path.join(work, 'wd');
    fs.mkdirSync(dir, { recursive: true });
    const b = spawnSync(bins.bun, ['build', path.join(here, '..', 'serve-workerd.ts'), '--outfile', path.join(dir, 'worker.js'), '--format', 'esm', '--target', 'browser'], { encoding: 'utf8' });
    if (b.status !== 0) throw new Error('bundle failed: ' + b.stderr + b.stdout);
    const flags = o.v8Flags?.length ? `,\n  v8Flags = [${o.v8Flags.map((f) => JSON.stringify(f)).join(', ')}]` : '';
    fs.writeFileSync(path.join(dir, 'config.capnp'), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "main", worker = (modules = [(name = "worker.js", esModule = embed "worker.js")], compatibilityDate = "2026-11-01")) ],
  sockets = [ (name = "http", address = "127.0.0.1:${port}", http = (), service = "main") ]${flags}
);
`);
    // stdbuf: V8 writes its --trace-gc lines to a buffered stdout; unbuffered they reach the log as they happen
    child = spawn('taskset', ['-c', cores, 'stdbuf', '-o0', bins.workerd, 'serve', '--experimental', 'config.capnp'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  } else {
    const flags = rt === 'bun' ? [] : ['--expose-gc', ...(o.nodeFlags ?? [])];
    const unbuf = flags.includes('--trace-gc') ? ['stdbuf', '-o0'] : [];
    child = spawn('taskset', ['-c', cores, ...unbuf, bins[rt], ...flags, path.join(here, '..', 'serve-node.ts'), String(port), rt], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  }
  const onData = (d: Buffer) => { for (const l of String(d).split('\n')) if (l) { lines.push(l); o.log?.(l); } };
  child.stdout!.on('data', onData);
  child.stderr!.on('data', onData);
  const call = async <T>(p: string, body: unknown = {}): Promise<T> => {
    const res = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(900000) });
    const text = await res.text();
    if (!res.ok) throw new Error(`${p} ${res.status}: ${text.slice(0, 600)}`);
    return JSON.parse(text) as T;
  };
  const srv: Server = { child, pid: child.pid!, rt, call, log: lines, stop: () => { try { child.kill('SIGKILL'); } catch { /* gone */ } } };
  process.on('exit', srv.stop);
  for (let i = 0; i < 150; i++) {
    try { await call('/info'); return srv; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  srv.stop();
  throw new Error('service did not start: ' + lines.slice(-5).join(' | '));
}
export const fixtureJson = (): { json: unknown; sha256: string; bytes: number } => {
  const gz = fs.readFileSync(path.join(root, 'fixtures/pg19.json.gz'));
  return { json: JSON.parse(zlib.gunzipSync(gz).toString()), sha256: createHash('sha256').update(gz).digest('hex'), bytes: gz.length };
};
