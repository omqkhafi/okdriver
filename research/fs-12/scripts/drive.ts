// Orchestrates one runtime: starts its service pinned to cores, runs the equality gate, calibrates, and takes the interleaved
// series. Writes results/run.<runtime>.json (aggregates and per-run rows only).
// Usage: node drive.ts <node22|node24|node26|bun|workerd> [--cells <regex>] [--runs 15] [--target 50] [--out <file>] [--cores 2,3] [--merge]
// --merge: take the cells just measured and write them into the existing output file, replacing the cells of the same name and recording the replacement in `reran`.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { median } from './lib/stats.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const work = path.join(root, 'work');
const args = process.argv.slice(2);
const rt = args[0] as string;
const opt = (k: string, d: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1]! : d; };
const cellRe = new RegExp(opt('--cells', '.'));
const RUNS = Number(opt('--runs', '15'));
const TARGET = Number(opt('--target', '50'));
const cores = opt('--cores', '2,3');
const PORT = { node22: 8811, node24: 8812, node26: 8813, bun: 8814, workerd: 8815 }[rt as 'node22'] ?? 8819;
const rules = JSON.parse(fs.readFileSync(path.join(root, 'rules.json'), 'utf8'));
const rulesSha = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'rules.json'))).digest('hex');
const bins: Record<string, string> = {
  node22: process.execPath,
  node24: path.join(work, 'rt/node_modules/node-linux-x64/bin/node'),
  node26: path.join(work, 'rt/node_modules/node-linux-x64-alias/bin/node'),
  bun: path.join(work, 'rt/node_modules/@oven/bun-linux-x64/bin/bun'),
  workerd: path.join(root, '../../node_modules/.bin/workerd'),
};

async function call<T>(p: string, body: unknown = {}): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${PORT}${p}`, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(600000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${p} ${res.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text) as T;
}
function ticksMs(pid: number): number {
  const f = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  const rest = f.slice(f.lastIndexOf(')') + 2).split(' ');
  return (Number(rest[11]) + Number(rest[12])) * 10; // utime, stime in 10 ms ticks
}

function startServer(): { child: ChildProcess; pid: number; version: string } {
  const env = { ...process.env } as Record<string, string>;
  delete env['BUN_OPTIONS']; delete env['NODE_OPTIONS'];
  let child: ChildProcess;
  if (rt === 'workerd') {
    const dir = path.join(work, 'wd');
    fs.mkdirSync(dir, { recursive: true });
    const b = spawnSync(bins['bun']!, ['build', path.join(here, 'serve-workerd.ts'), '--outfile', path.join(dir, 'worker.js'), '--format', 'esm', '--target', 'browser', '--external', '../kernel/*.wasm'], { encoding: 'utf8' });
    if (b.status !== 0) throw new Error('bundle failed: ' + b.stderr + b.stdout);
    let js = fs.readFileSync(path.join(dir, 'worker.js'), 'utf8');
    js = js.replace('../kernel/decode-planted.wasm', './decode-planted.wasm').replace('../kernel/decode.wasm', './decode.wasm');
    fs.writeFileSync(path.join(dir, 'worker.js'), js);
    fs.copyFileSync(path.join(root, 'kernel/decode.wasm'), path.join(dir, 'decode.wasm'));
    fs.copyFileSync(path.join(root, 'kernel/decode-planted.wasm'), path.join(dir, 'decode-planted.wasm'));
    fs.writeFileSync(path.join(dir, 'config.capnp'), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "main", worker = (modules = [(name = "worker.js", esModule = embed "worker.js"), (name = "decode.wasm", wasm = embed "decode.wasm"), (name = "decode-planted.wasm", wasm = embed "decode-planted.wasm")], compatibilityDate = "2026-11-01")) ],
  sockets = [ (name = "http", address = "127.0.0.1:${PORT}", http = (), service = "main") ]
);
`);
    child = spawn('taskset', ['-c', cores, bins['workerd']!, 'serve', '--experimental', 'config.capnp'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  } else {
    const flags = rt === 'bun' ? [] : ['--expose-gc'];
    child = spawn('taskset', ['-c', cores, bins[rt]!, ...flags, path.join(here, 'serve-node.ts'), String(PORT), rt], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  }
  child.stdout!.on('data', () => {});
  child.stderr!.on('data', (d) => process.stderr.write(`[${rt}] ${d}`));
  return { child, pid: child.pid!, version: '' };
}
async function waitReady() {
  for (let i = 0; i < 100; i++) {
    try { await call('/info'); return; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error('service did not start');
}
const r4 = (x: number) => Number(x.toPrecision(4));

interface PrepImpl { name: string; kind: string; note: string; status: string; detail: string; cases: number; failed: number }
interface Prep { cell: string; group: string; ops: number; opsUnit: string; desc: string; cases: number; oracle: { checked: number; failed: number; failedCases: string[] }; impls: PrepImpl[] }
interface Info { version: string; cells: { id: string; group: string; workload: string; impls: { name: string; kind: string }[] }[] }

function checkRules(info: Info) {
  const problems: string[] = [];
  for (const [w, def] of Object.entries(rules.workloads as Record<string, { cells: string[]; js_candidates?: string[]; accelerator_candidates?: string[]; reported_only_candidates?: string[] }>)) {
    const have = info.cells.filter((c) => c.workload === w);
    const ids = have.map((c) => c.id).sort().join(',');
    if (ids !== [...def.cells].sort().join(',')) problems.push(`${w}: cells in rules.json differ from the suite: ${ids} vs ${[...def.cells].sort().join(',')}`);
    if (w === 'B') continue;
    const names = new Set(have.flatMap((c) => c.impls.filter((i) => i.kind !== 'planted').map((i) => i.name)));
    const listed = new Set([...(def.js_candidates ?? []), ...(def.accelerator_candidates ?? []), ...(def.reported_only_candidates ?? [])]);
    for (const n of names) if (!listed.has(n)) problems.push(`${w}: candidate ${n} is in the suite but not in rules.json`);
    for (const n of listed) if (!names.has(n)) problems.push(`${w}: candidate ${n} is in rules.json but not in the suite`);
  }
  if (problems.length) throw new Error('rules.json and the suite disagree:\n' + problems.join('\n'));
}

async function main() {
  const { child, pid } = startServer();
  const done = () => { try { child.kill('SIGKILL'); } catch { /* gone */ } };
  process.on('exit', done);
  try {
    await waitReady();
    const info = await call<Info & { pid?: number; v8?: string }>('/info');
    checkRules(info);
    const out: Record<string, unknown> = {
      runtime: rt, version: info.version, v8: info.v8 ?? null, ua: (info as { ua?: string }).ua ?? null, rulesSha, startedAt: new Date().toISOString(),
      host: { cores, pinned: 'service on cores ' + cores + ', driver on core 0' }, params: { runs: RUNS, targetMs: TARGET, warmupRounds: 2 },
    };
    out['probes'] = await call('/probes');
    out['oneTime'] = await call('/one-time');
    const cellsOut: Record<string, unknown> = {};
    out['cells'] = cellsOut;
    const t00 = Date.now();
    for (const c of info.cells) {
      if (!cellRe.test(c.id)) continue;
      const prep = await call<Prep>('/prep', { cell: c.id });
      const timedImpls = prep.impls.filter((i) => i.status === 'ok' && i.kind !== 'planted');
      const names = timedImpls.map((i) => i.name);
      const state = new Map<string, { n: number; A: number[]; B: number[]; cpuIn: number; cpuInOps: number; cpuTick: number; cpuTickOps: number; intMs: number; extMs: number }>();
      for (const nm of names) {
        let n = (await call<{ n: number; ms: number }>('/calibrate', { cell: c.id, impl: nm, targetMs: TARGET })).n;
        for (let i = 0; i < 3; i++) await call('/run', { cell: c.id, impl: nm, n });
        n = (await call<{ n: number; ms: number }>('/calibrate', { cell: c.id, impl: nm, targetMs: TARGET })).n;
        state.set(nm, { n, A: [], B: [], cpuIn: 0, cpuInOps: 0, cpuTick: 0, cpuTickOps: 0, intMs: 0, extMs: 0 });
      }
      const once = async (nm: string, series: 'A' | 'B' | null) => {
        const s = state.get(nm)!;
        const k0 = ticksMs(pid);
        const e0 = performance.now();
        const r = await call<{ ms: number; cpuUs: number | null }>('/run', { cell: c.id, impl: nm, n: s.n });
        const e1 = performance.now();
        const k1 = ticksMs(pid);
        if (!series) return;
        s[series].push(r4((r.ms * 1e6) / (s.n * prep.ops)));
        if (series === 'A') {
          if (r.cpuUs !== null) { s.cpuIn += r.cpuUs; s.cpuInOps += s.n * prep.ops; }
          s.cpuTick += k1 - k0; s.cpuTickOps += s.n * prep.ops; s.intMs += r.ms; s.extMs += e1 - e0;
        }
      };
      for (let w = 0; w < 2; w++) for (const nm of names) await once(nm, null);
      for (let r = 0; r < RUNS; r++) {
        for (const nm of names) await once(nm, 'A');
        for (const nm of [...names].reverse()) await once(nm, 'B');
      }
      const impls = [];
      for (const i of prep.impls) {
        const s = state.get(i.name);
        let ret: { bytesPerOp: number | null; note: string } | null = null;
        if (s && c.group !== 'B-call' && !c.id.startsWith('B-')) { try { ret = await call('/retained', { cell: c.id, impl: i.name }); } catch (e) { ret = { bytesPerOp: null, note: String(e).slice(0, 120) }; } }
        impls.push({
          name: i.name, kind: i.kind, status: i.status, detail: i.detail, note: i.note,
          ...(s ? { n: s.n, A: s.A, B: s.B, medianA: median(s.A), medianB: median(s.B), cpuNsPerOpInproc: s.cpuInOps ? r4((s.cpuIn * 1000) / s.cpuInOps) : null, cpuNsPerOpTicks: s.cpuTickOps ? r4((s.cpuTick * 1e6) / s.cpuTickOps) : null, timerRatio: r4(s.intMs / s.extMs), retained: ret } : {}),
        });
      }
      cellsOut[c.id] = { group: prep.group, workload: c.workload, ops: prep.ops, opsUnit: prep.opsUnit, desc: prep.desc, cases: prep.cases, oracle: prep.oracle, impls };
      console.log(`[${rt}] ${c.id} ${names.length} candidates, ${((Date.now() - t00) / 1000).toFixed(0)} s`);
    }
    out['finishedAt'] = new Date().toISOString();
    const file = opt('--out', path.join(root, 'results', `run.${rt}.json`));
    if (args.includes('--merge')) {
      const old = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown> & { cells: Record<string, unknown>; reran?: Record<string, string>[] };
      Object.assign(old.cells, cellsOut);
      old.reran = [...(old.reran ?? []), { at: out['finishedAt'] as string, cells: Object.keys(cellsOut).join(','), version: String(out['version']), reason: 'B cells re-run after the wasm copy candidates were fixed to reuse one view (see README, defects)' }];
      fs.writeFileSync(file, JSON.stringify(old));
      console.log('merged', Object.keys(cellsOut).length, 'cells into', file);
      return;
    }
    fs.writeFileSync(file, JSON.stringify(out));
    console.log('wrote', file, fs.statSync(file).size, 'bytes');
  } finally { done(); }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
