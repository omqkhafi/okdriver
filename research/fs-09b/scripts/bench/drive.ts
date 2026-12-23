// One runtime, one pass, as FS-09: gate, calibration, then interleaved series A (in order) and B (the same code in
// reverse order: the null twin). Usage: bun drive.ts <bun|node24|workerd> <pass-name>
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const work = path.join(root, 'work');
const [rt, pass] = process.argv.slice(2) as [string, string];
const RUNS = 15, WARM = 2, TARGET = 50;

const rules = fs.readFileSync(path.join(root, 'rules.json'));
const frozen = fs.readFileSync(path.join(root, 'results/rules.sha256'), 'utf8').split(/\s+/)[0];
if (createHash('sha256').update(rules).digest('hex') !== frozen) throw new Error('rules.json differs from the frozen hash');
const gz = fs.readFileSync(path.join(root, 'fixtures/my84.json.gz'));
fs.mkdirSync(work, { recursive: true });
fs.writeFileSync(path.join(work, 'fixture.json'), zlib.gunzipSync(gz));

const port = { bun: 8841, node24: 8842, workerd: 8843 }[rt]!;
let child;
if (rt === 'workerd') {
  const dir = path.join(work, 'wd');
  fs.mkdirSync(dir, { recursive: true });
  const b = spawnSync('bun', ['build', path.join(here, 'serve-workerd.ts'), '--outfile', path.join(dir, 'worker.js'), '--format', 'esm', '--target', 'browser'], { encoding: 'utf8' });
  if (b.status !== 0) throw new Error(b.stderr + b.stdout);
  fs.writeFileSync(path.join(dir, 'config.capnp'), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "main", worker = (modules = [(name = "worker.js", esModule = embed "worker.js")], compatibilityDate = "2026-11-01")) ],
  sockets = [ (name = "http", address = "127.0.0.1:${port}", http = (), service = "main") ]
);
`);
  child = spawn('taskset', ['-c', '2,3', path.join(root, '../../node_modules/.bin/workerd'), 'serve', '--experimental', 'config.capnp'], { cwd: dir, stdio: ['ignore', 'inherit', 'inherit'] });
} else {
  const bin = rt === 'bun' ? process.execPath : path.join(work, 'rt/node_modules/node-linux-x64/bin/node');
  child = spawn('taskset', ['-c', '2,3', bin, path.join(here, 'serve-node.ts'), String(port)], { stdio: ['ignore', 'inherit', 'inherit'] });
}
process.on('exit', () => child.kill('SIGKILL'));

async function call<T>(p: string, body: unknown = {}): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', body: JSON.stringify(body) });
  const t = await res.text();
  if (!res.ok) throw new Error(`${p} ${res.status}: ${t.slice(0, 400)}`);
  return JSON.parse(t) as T;
}
let info: { version: string; cells: string[]; rows: number } | undefined;
for (let i = 0; i < 100 && !info; i++) { try { info = await call('/info'); } catch { await new Promise((r) => setTimeout(r, 200)); } }
if (!info) throw new Error('service did not start');

const r4 = (x: number) => Number(x.toPrecision(4));
const cells: Record<string, unknown> = {};
for (const cell of info.cells) {
  const gates = await call<{ name: string; wrong: number; checked: number; example?: string }[]>('/gate', { cell });
  const state = new Map<string, { n: number; A: number[]; B: number[] }>();
  for (const g of gates) {
    let { n } = await call<{ n: number }>('/calibrate', { cell, impl: g.name, targetMs: TARGET });
    for (let i = 0; i < 3; i++) await call('/run', { cell, impl: g.name, n });
    ({ n } = await call<{ n: number }>('/calibrate', { cell, impl: g.name, targetMs: TARGET }));
    state.set(g.name, { n, A: [], B: [] });
  }
  const names = gates.map((g) => g.name);
  const once = async (name: string, series: 'A' | 'B' | null) => {
    const s = state.get(name)!;
    const r = await call<{ ms: number }>('/run', { cell, impl: name, n: s.n });
    if (series) s[series].push(r4((r.ms * 1e6) / (s.n * info!.rows)));
  };
  for (let w = 0; w < WARM; w++) for (const nm of names) await once(nm, null);
  for (let r = 0; r < RUNS; r++) {
    for (const nm of names) await once(nm, 'A');
    for (const nm of [...names].reverse()) await once(nm, 'B');
  }
  cells[cell] = { impls: gates.map((g) => ({ ...g, ...state.get(g.name)! })) };
}
fs.writeFileSync(path.join(root, `results/bench.${pass}.${rt}.json`), JSON.stringify({ runtime: rt, version: info.version, rulesSha: frozen, fixtureSha256: createHash('sha256').update(gz).digest('hex'), at: new Date().toISOString(), cells }));
console.log(rt, pass, 'done', info.version);
process.exit(0);
