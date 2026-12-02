// How the driver talks to one benchmark host per core: a child process (node, bun) or a workerd server (HTTP).
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { coreById } from '../../lib/registry.ts';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const WORK = join(ROOT, 'work');
export const NODE24 = '/opt/node24/bin/node';
export const BUN145 = join(WORK, 'bun145', 'bun');
export const WORKERD = join(ROOT, '..', '..', 'node_modules', '.bin', 'workerd');
export const COMPAT_DATE = '2026-11-01';
export type Runtime = 'node' | 'bun' | 'workerd';
export interface Host { call(cmd: Record<string, unknown>): Promise<any>; stop(): Promise<void> }

const pin = (cpus: string, argv: string[]): [string, string[]] => ['taskset', ['-c', cpus, ...argv]];
const CPUS = process.env.FS13_CPUS ?? '1,2';

class ProcHost implements Host {
  private child: ChildProcess;
  private lines: string[] = [];
  private waiter: ((l: string) => void) | null = null;
  constructor(argv: string[]) {
    const [cmd, args] = pin(CPUS, argv);
    this.child = spawn(cmd, args, { cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit'] });
    createInterface({ input: this.child.stdout! }).on('line', (l) => { if (this.waiter) { const w = this.waiter; this.waiter = null; w(l); } else this.lines.push(l); });
  }
  call(cmd: Record<string, unknown>): Promise<any> {
    return new Promise((resolve) => {
      const take = (l: string): void => resolve(JSON.parse(l));
      const queued = this.lines.shift();
      if (queued !== undefined) take(queued); else this.waiter = take;
      this.child.stdin!.write(JSON.stringify(cmd) + '\n');
    });
  }
  async stop(): Promise<void> { this.child.stdin!.write('{"cmd":"exit"}\n'); await new Promise((r) => this.child.once('exit', r)); }
}

class WorkerdHost implements Host {
  private child: ChildProcess;
  private port: number;
  constructor(child: ChildProcess, port: number) { this.child = child; this.port = port; }
  async call(cmd: Record<string, unknown>): Promise<any> {
    const { cmd: name, ...rest } = cmd;
    const q = new URLSearchParams(Object.entries(rest).map(([k, v]): [string, string] => [k, String(v)]));
    const r = await fetch(`http://127.0.0.1:${this.port}/${name}?${q}`);
    return r.json();
  }
  async stop(): Promise<void> { this.child.kill(); await new Promise((r) => this.child.once('exit', r)); }
}

let nextPort = 18700;
export const startHost = async (rt: Runtime, coreId: string, mode: 'time' | 'alloc' = 'time'): Promise<Host> => {
  // `hand-null` is the hand-written core in a second, separate host: the null comparison.
  const entry = coreById(coreId === 'hand-null' ? 'hand' : coreId);
  // timing hosts run with default V8 flags; the allocation host gets a young generation big enough that one pass never triggers a scavenge
  if (rt === 'node') return new ProcHost([NODE24, ...(mode === 'alloc' ? ['--expose-gc', '--min-semi-space-size=64', '--max-semi-space-size=64'] : []), 'scripts/bench-proc.ts', entry.path]);
  if (rt === 'bun') return new ProcHost([BUN145, 'scripts/bench-proc.ts', entry.path]);
  const entrySrc = `import { Core } from ${JSON.stringify(join(ROOT, entry.path))};\nimport { worker } from ${JSON.stringify(join(ROOT, 'scripts/bench-worker-main.ts'))};\nexport default worker(Core);\n`;
  return startWorkerd(`${coreId.replace(/[^a-z0-9-]/gi, '_')}`, entrySrc);
};

/** Bundles `entrySrc` (a TS module with a default export `{ fetch }`) with bun and serves it with the repo's workerd. */
export const startWorkerd = async (name: string, entrySrc: string): Promise<Host> => {
  const port = nextPort++;
  const dir = join(WORK, 'workerd', `${name}-${port}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'entry.ts'), entrySrc);
  const b = await new Promise<number>((res) => spawn(BUN145, ['build', join(dir, 'entry.ts'), '--target=browser', '--format=esm', '--outfile', join(dir, 'worker.js')], { stdio: 'inherit' }).on('exit', (c) => res(c ?? 1)));
  if (b !== 0) throw new Error('bundle failed for ' + name);
  writeFileSync(join(dir, 'config.capnp'), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "main", worker = .w) ],
  sockets = [ (name = "http", address = "127.0.0.1:${port}", http = (), service = "main") ],
);
const w :Workerd.Worker = (
  modules = [ (name = "worker", esModule = embed "worker.js") ],
  compatibilityDate = "${COMPAT_DATE}",
);
`);
  const [cmd, args] = pin(CPUS, [WORKERD, 'serve', join(dir, 'config.capnp')]);
  const child = spawn(cmd, args, { cwd: dir, stdio: ['ignore', 'inherit', 'inherit'] });
  const host = new WorkerdHost(child, port);
  for (let i = 0; i < 200; i++) { try { const r = await fetch(`http://127.0.0.1:${port}/health`); if (r.ok) return host; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 50)); }
  throw new Error('workerd did not start for ' + name);
};
