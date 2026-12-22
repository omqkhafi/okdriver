// One case in one process, so unhandled errors are counted per case. Argument: the case as JSON.
// Prints READY, waits for "GO <epoch ms of the fault>" on stdin, then prints "RESULT <json>".
import { createInterface } from 'node:readline';
import { DeadPeerError, MECHANISMS, Pool, type Target } from './lib/conn.ts';

export interface CaseSpec {
  runtime: string; engine: Target['engine']; host: string; port: number;
  mechanism: string; state: 'connect' | 'idle' | 'idle-then-call' | 'in-flight' | 'in-flight-then-call' | 'pipeline'; fault: string;
  boundMs: number;
}

const spec = JSON.parse(process.argv[2]!) as CaseSpec;
const unhandled: string[] = [];
process.on('uncaughtException', (e: NodeJS.ErrnoException) => unhandled.push(`uncaughtException ${e.code ?? e.message}`));
process.on('unhandledRejection', (e) => unhandled.push(`unhandledRejection ${String(e)}`));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const healthy = spec.fault === 'none';
const slow = spec.engine === 'postgres' ? `select pg_sleep(${healthy ? 10 : 60})` : `select sleep(${healthy ? 10 : 60})`;
const pool = new Pool(spec, MECHANISMS[spec.mechanism]!, spec.state === 'pipeline' || spec.state === 'in-flight-then-call' ? 4 : 1);

interface Caller { role: string; issuedAt: number; settledAt?: number; ok?: boolean; typed?: boolean; reason?: string }
const callers: Caller[] = [];
function call(role: string, sql: string): void {
  const c: Caller = { role, issuedAt: Date.now() };
  callers.push(c);
  pool.query(sql).then(
    () => { c.settledAt = Date.now(); c.ok = true; },
    (e: Error) => { c.settledAt = Date.now(); c.ok = false; c.typed = e instanceof DeadPeerError; c.reason = e instanceof DeadPeerError ? e.reason : e.message; },
  );
}
const threeCallers = () => { call('caller', 'select 1'); call('waiter', 'select 1'); call('waiter', 'select 1'); };

const go = new Promise<number>((resolve) => {
  createInterface({ input: process.stdin }).once('line', (l) => resolve(Number(l.split(' ')[1])));
});

let setupError: string | undefined;
if (spec.state === 'idle' || spec.state === 'idle-then-call') {
  await pool.query('select 1').catch((e: Error) => { setupError = e.message; });
} else if (spec.state === 'in-flight-then-call') {
  call('caller', slow);
  await sleep(700);
  if (callers[0]!.settledAt) setupError = 'settled before the fault: ' + callers[0]!.reason;
} else if (spec.state === 'in-flight' || spec.state === 'pipeline') {
  call('caller', slow);
  if (spec.state === 'pipeline') for (let i = 0; i < 3; i++) call('caller', 'select 1');
  call('waiter', 'select 1'); call('waiter', 'select 1');
  await sleep(700);
  if (callers.some((c) => c.settledAt)) setupError = 'settled before the fault: ' + callers.find((c) => c.settledAt)!.reason;
}
process.stdout.write('READY\n');
const t0 = await go;

if (spec.state === 'connect') { await sleep(100); threeCallers(); }
let arrived = spec.state !== 'idle' && spec.state !== 'idle-then-call' && spec.state !== 'in-flight-then-call';
const arriveAt = t0 + (spec.state === 'idle' ? 25000 : 1000);
for (;;) {
  const now = Date.now();
  if (!arrived && now >= arriveAt) { arrived = true; threeCallers(); }
  if (arrived && callers.every((c) => c.settledAt || now > Math.max(t0, c.issuedAt) + spec.boundMs)) break;
  await sleep(50);
}
const unsettled = callers.filter((c) => !c.settledAt).length;
const out = {
  setupError,
  unsettled,
  detectMs: pool.conn.dead ? pool.conn.deadAt - t0 : null,
  detectedBy: pool.conn.dead?.reason ?? null,
  events: [...pool.conn.events],
  callers: callers.map((c) => ({ role: c.role, ok: c.ok ?? null, typed: c.typed ?? null, reason: c.reason ?? null, ms: c.settledAt ? c.settledAt - Math.max(t0, c.issuedAt) : null })),
};
// Teardown, then a grace period so that a late 'error' event is still counted.
pool.conn.destroy();
await sleep(1000);
process.stdout.write('RESULT ' + JSON.stringify({ ...out, unhandled }) + '\n');
process.exit(0);
