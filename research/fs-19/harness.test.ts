// Checks of the harness that need no server: the CancelRequest bytes, the delay proxy, the counting and the frozen rule.
import { test, expect } from 'bun:test';
import net from 'node:net';
import { cancelPacket, sendCancel } from './scripts/lib/cancel.ts';
import { DelayProxy } from './scripts/lib/proxy.ts';
import { tally, percentiles } from './scripts/lib/tally.ts';
import { judge, type TargetRows, type Row } from './scripts/lib/judge.ts';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

test('CancelRequest is length, code 80877102, process id, secret key', () => {
  expect(hex(cancelPacket(7, new Uint8Array([1, 2, 3, 4])))).toBe('0000001004d2162e0000000701020304');
});

test('the proxy delays a cancel connection and still delivers its bytes after the sender closed', async () => {
  let got = 0, closedByServer = 0;
  const server = net.createServer((s) => s.on('data', () => { got = performance.now(); closedByServer++; s.end(); }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const serverPort = (server.address() as net.AddressInfo).port;
  const port = 20000 + Math.floor(Math.random() * 20000);
  const proxy = new DelayProxy(port, serverPort);
  proxy.cancelDelayMs = 40;
  await proxy.start();
  const t0 = performance.now();
  const r = await sendCancel('127.0.0.1', port, 1, new Uint8Array(4));
  expect(r.ok).toBe(true);
  expect(got - t0).toBeGreaterThanOrEqual(38);
  // A sender that does not wait for the close, as Supavisor does not.
  const s = net.connect({ host: '127.0.0.1', port }, () => { s.write(cancelPacket(1, new Uint8Array(4))); s.end(); });
  await new Promise((res) => setTimeout(res, 150));
  expect(closedByServer).toBe(2);
  expect(proxy.pendingCancels).toBe(0);
  await proxy.stop();
  server.close();
});

test('a trial that sent no cancel counts nowhere', () => {
  const t = tally([{ sent: true, late: true }, { sent: true }, { sent: false }, { sent: true, onTarget: true, addedMs: 2 }]);
  expect([t.sent, t.notSent, t.late, t.onTarget, t.noEffect]).toEqual([3, 1, 1, 1, 1]);
  expect(percentiles([])).toBeNull();
});

const row = (cell: string, variant: string, late = 0, otherClientHits = 0): Row => ({ cell, variant, late, otherClientHits, absorbed: 0, sent: 10 });
const target = (name: string, bad: Partial<Record<'F1' | 'F2' | 'F3', Row[]>> = {}): TargetRows => ({
  target: name,
  rows: (['F1', 'F2', 'F3'] as const).flatMap((v) => bad[v] ?? (name.startsWith('direct-') ? ['sweep', 'tx', 'freeze'] : ['sweep', 'cross', 'tx']).map((c) => row(c, v))),
});
const required = ['direct-pg14', 'direct-pg19', 'pgbouncer', 'supavisor'];

test('outcome a: a variant passes every required target', () => {
  const v = judge(required.map((r) => target(r)), required);
  expect([v.outcome, v.variant]).toEqual(['a', 'F1']);
});

test('one hit on another client fails the variant on that target, and leaves outcome b', () => {
  const bad = (v: string) => [row('sweep', v), row('cross', v, 0, 1), row('tx', v)];
  const v = judge([target('direct-pg14'), target('direct-pg19'), target('pgbouncer'), target('supavisor', { F1: bad('F1'), F2: bad('F2'), F3: bad('F3') })], required);
  expect([v.outcome, v.failsOn.F1]).toEqual(['b', ['supavisor']]);
});

test('outcome c: every variant has a late hit on a direct target', () => {
  const bad = (v: string) => [row('sweep', v, 1), row('tx', v), row('freeze', v)];
  const v = judge([target('direct-pg14', { F1: bad('F1'), F2: bad('F2'), F3: bad('F3') }), target('direct-pg19'), target('pgbouncer'), target('supavisor')], required);
  expect(v.outcome).toBe('c');
});

test('a missing deciding cell is not a pass', () => {
  const v = judge([target('direct-pg14', { F1: [row('sweep', 'F1')], F2: [row('sweep', 'F2')], F3: [row('sweep', 'F3')] })], required);
  expect(v.outcome).toBe('incomplete');
});
