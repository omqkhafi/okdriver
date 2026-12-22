// Orchestrator. Usage: bun scripts/run.ts <run-label> [fault ...]   (default: every fault, then the planted control)
// Needs root (nftables) and a running Docker daemon.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { CaseSpec } from './case.ts';
import { RESULTS, ROOT, WORK } from './lib/paths.ts';

const rules = JSON.parse(readFileSync(ROOT + 'rules.json', 'utf8'));
const protocol = JSON.parse(readFileSync(ROOT + 'protocol.json', 'utf8'));
const sha = (f: string) => createHash('sha256').update(readFileSync(ROOT + f)).digest('hex');
const sh = (cmd: string, allowFail = false): string => {
  const r = spawnSync('bash', ['-c', cmd], { encoding: 'utf8' });
  if (r.status !== 0 && !allowFail) throw new Error(`failed: ${cmd}\n${r.stdout}${r.stderr}`);
  return (r.stdout ?? '').trim();
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ENGINES = protocol.engines as CaseSpec['engine'][];
const SERVER = {
  postgres: { name: 'fs22-postgres', port: 5432, run: '-e POSTGRES_USER=fs22 -e POSTGRES_DB=fs22 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:19.0 -c max_connections=2000', probe: "psql -h 127.0.0.1 -U fs22 -d fs22 -tAc 'select version()'" },
  mysql: { name: 'fs22-mysql', port: 3306, run: '-e MYSQL_ALLOW_EMPTY_PASSWORD=yes mysql:latest --max-connections=2000', probe: "mysql -h 127.0.0.1 -uroot -N -e 'select version()'" },
  mariadb: { name: 'fs22-mariadb', port: 3306, run: '-e MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=yes mariadb:latest --max-connections=2000', probe: "mariadb -h 127.0.0.1 -uroot -N -e 'select version()'" },
} as const;

const address = (e: CaseSpec['engine']) => sh(`docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' ${SERVER[e].name}`);

async function ready(e: CaseSpec['engine']): Promise<string> {
  for (let i = 0; i < 180; i++) {
    const v = sh(`docker exec ${SERVER[e].name} ${SERVER[e].probe} 2>/dev/null`, true);
    if (v) return v;
    await sleep(1000);
  }
  throw new Error(`${e} did not become ready`);
}

async function servers(): Promise<Record<string, string>> {
  const versions: Record<string, string> = {};
  for (const e of ENGINES) {
    if (!sh(`docker ps -aq -f name=^${SERVER[e].name}$`)) sh(`docker run -d --name ${SERVER[e].name} ${SERVER[e].run}`);
    else sh(`docker start ${SERVER[e].name}`);
    versions[e] = await ready(e);
    if (e !== 'postgres') {
      const cli = e === 'mysql' ? 'mysql' : 'mariadb';
      sh(`docker exec ${SERVER[e].name} ${cli} -uroot -e "CREATE USER IF NOT EXISTS 'fs22'@'%' IDENTIFIED BY ''"`);
    }
  }
  return versions;
}

const nftSetup = () => sh(`nft delete table inet fs22 2>/dev/null; nft add table inet fs22 && nft add set inet fs22 dead '{ type inet_service; }' && nft add chain inet fs22 in '{ type filter hook input priority 0; }' && nft add rule inet fs22 in iifname lo tcp dport @dead counter drop && nft add rule inet fs22 in iifname lo tcp sport @dead counter drop`);

let proxy: ChildProcess;
let proxyAck: (() => void) | undefined;
function startProxy(): void {
  proxy = spawn('node', [ROOT + 'scripts/proxy.ts'], { stdio: ['pipe', 'pipe', 'inherit'] });
  createInterface({ input: proxy.stdout! }).on('line', () => proxyAck?.());
}
const proxyCmd = (c: unknown) => new Promise<void>((res) => { proxyAck = res; proxy.stdin!.write(JSON.stringify(c) + '\n'); });

interface Running { spec: CaseSpec; child: ChildProcess; ready: Promise<void>; result: Promise<Record<string, unknown>> }
function start(spec: CaseSpec): Running {
  const child = spawn(spec.runtime, [ROOT + 'scripts/case.ts', JSON.stringify(spec)], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr!.on('data', (d) => { stderr += d; });
  let readyOk!: () => void;
  let resultOk!: (r: Record<string, unknown>) => void;
  const ready = new Promise<void>((r) => { readyOk = r; });
  const result = new Promise<Record<string, unknown>>((r) => { resultOk = r; });
  createInterface({ input: child.stdout! }).on('line', (l) => {
    if (l === 'READY') readyOk();
    else if (l.startsWith('RESULT ')) resultOk(JSON.parse(l.slice(7)));
  });
  const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
  child.on('exit', (code, signal) => { clearTimeout(timer); readyOk(); resultOk({ crashed: `exit ${code ?? signal}`, stderr: stderr.slice(-400) }); });
  return { spec, child, ready, result };
}

const PROXIED = ['drop', 'stall', 'rst', 'fin', 'none'];
let nextPort = 20000;

async function batch(label: string, fault: string, cases: Omit<CaseSpec, 'host' | 'port' | 'fault' | 'boundMs'>[], out: string): Promise<void> {
  const proxied = PROXIED.includes(fault);
  const ips = Object.fromEntries(ENGINES.map((e) => [e, address(e)]));
  const lanes: [number, string, number][] = [];
  const specs: CaseSpec[] = cases.map((c) => {
    let host = fault === 'refused' ? '127.0.0.1' : ips[c.engine]!;
    let port: number = fault === 'refused' ? 1 : SERVER[c.engine].port;
    if (proxied) { const p = nextPort++; lanes.push([p, host, port]); host = '127.0.0.1'; port = p; }
    return { ...c, host, port, fault, boundMs: rules.boundMs };
  });
  if (proxied) await proxyCmd({ cmd: 'listen', lanes });
  const running = specs.map(start);
  await Promise.all(running.map((r) => r.ready));
  const t0 = Date.now();
  const ports = lanes.map((l) => l[0]);
  if (fault === 'drop') sh(`nft add element inet fs22 dead '{ ${ports.join(', ')} }'`);
  else if (fault === 'stall' || fault === 'rst' || fault === 'fin') await proxyCmd({ cmd: 'fault', ports, mode: fault });
  else if (fault === 'kill') sh(`docker kill -s KILL ${ENGINES.map((e) => SERVER[e].name).join(' ')}`);
  else if (fault === 'pause') sh(`docker pause ${ENGINES.map((e) => SERVER[e].name).join(' ')}`);
  const faultAppliedMs = Date.now() - t0;
  for (const r of running) r.child.stdin!.write(`GO ${t0}\n`);
  for (const r of running) {
    const res = await r.result;
    const { host: _h, port: _p, boundMs: _b, ...spec } = r.spec;
    // Compact, to keep the recorded results small: callers are [role, ok, typed, reason, ms].
    const callers = (res.callers as Record<string, unknown>[] | undefined)?.map((c) => [c.role === 'waiter' ? 'w' : 'c', c.ok, c.typed, c.reason, c.ms]);
    const events = (res.events as string[] | undefined)?.join(',');
    appendFileSync(out, JSON.stringify({ ...spec, faultAppliedMs, ...res, callers, events }) + '\n');
  }
  if (fault === 'drop') sh('nft flush set inet fs22 dead');
  if (fault === 'pause') sh(`docker unpause ${ENGINES.map((e) => SERVER[e].name).join(' ')}`);
  if (proxied) await proxyCmd({ cmd: 'reset' });
  await servers(); // restarts killed containers and clears nothing else
  // Sleeping statements of the previous batch must not pile up.
  sh(`docker restart -t 0 ${ENGINES.map((e) => SERVER[e].name).join(' ')}`);
  await servers();
}

const [label, ...only] = process.argv.slice(2);
if (!label) throw new Error('usage: bun scripts/run.ts <run-label> [fault ...]');
mkdirSync(RESULTS, { recursive: true });
mkdirSync(WORK, { recursive: true });
const hashes = `${sha('rules.json')}  rules.json\n${sha('protocol.json')}  protocol.json\n`;
if (!existsSync(RESULTS + 'rules.sha256')) writeFileSync(RESULTS + 'rules.sha256', hashes);
if (label.startsWith('run') && readFileSync(RESULTS + 'rules.sha256', 'utf8') !== hashes) throw new Error('rules.json or protocol.json changed after the freeze');

const out = `${label.startsWith('run') ? RESULTS : WORK}${label}.jsonl`;
const versions = await servers();
writeFileSync(`${label.startsWith('run') ? RESULTS : WORK}${label}.env.json`, JSON.stringify({
  date: new Date().toISOString(), kernel: sh('uname -r'), bun: sh('bun --version'), node: sh('node --version'), versions,
  images: Object.fromEntries(ENGINES.map((e) => [e, sh(`docker inspect -f '{{index .RepoDigests 0}}' ${protocol.images[e]}`)])),
  sysctl: sh('sysctl net.ipv4.tcp_keepalive_time net.ipv4.tcp_keepalive_intvl net.ipv4.tcp_keepalive_probes net.ipv4.tcp_retries2 net.ipv4.tcp_syn_retries').split('\n'),
}, null, 1) + '\n');
nftSetup();
startProxy();

const matrix = (mechanisms: string[], states: string[]) =>
  mechanisms.flatMap((mechanism) => states.flatMap((state) => ENGINES.flatMap((engine) => (protocol.runtimes as string[]).map((runtime) => ({ runtime, engine, mechanism, state: state as CaseSpec['state'] })))));

const faults = only.length ? only : ['none', 'rst', 'fin', 'drop', 'stall', 'kill', 'pause', 'planted'];
for (const fault of faults) {
  if (fault === 'planted') {
    for (const [realFault, mechanism, state] of [['rst', 'planted-no-listener', 'in-flight'], ['drop', 'planted-no-listener-keepalive', 'in-flight'], ['refused', 'planted-no-listener', 'connect']] as const) {
      console.log(new Date().toISOString().slice(11, 19), label, 'planted', realFault);
      await batch(label, realFault, matrix([mechanism], [state]), out);
    }
    continue;
  }
  const states = fault === 'none' ? ['idle', 'in-flight', 'in-flight-then-call', 'pipeline'] : Object.keys(protocol.states);
  const cases = matrix(Object.keys(protocol.mechanisms), states);
  for (const half of [0, 1]) {
    const part = cases.filter((_, i) => i % 2 === half);
    console.log(new Date().toISOString().slice(11, 19), label, fault, `half ${half}`, part.length);
    await batch(label, fault, part, out);
  }
}
proxy!.kill();
sh('nft delete table inet fs22');
console.log('done', new Date().toISOString().slice(11, 19));
