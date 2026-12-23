// Checks of the harness that need no server: which packets the hop delays, its ordering, the counting and the frozen rule.
import { test, expect } from 'bun:test';
import net from 'node:net';
import { DelayProxy, isCancelPacket } from './scripts/lib/proxy.ts';
import { frame } from './wire/shared/packet.ts';
import { comQuery, waits } from './scripts/lib/kill.ts';
import { judge, score, type TargetRows, type Row } from './scripts/lib/judge.ts';

const packet = (sql: string) => frame(comQuery(sql), 0).bytes;

test('only KILL and the lookup are cancel packets', () => {
  expect(isCancelPacket(packet('KILL QUERY 7'))).toBe(true);
  expect(isCancelPacket(packet('kill query id 7'))).toBe(true);
  expect(isCancelPacket(packet('/*okl*/ SELECT query_id FROM x'))).toBe(true);
  expect(isCancelPacket(packet('/*okd-1*/ SELECT 1'))).toBe(false);
  expect(isCancelPacket(packet('SELECT 1'))).toBe(false);
});

test('the hop delays a KILL, keeps order and counts it until the server answers', async () => {
  const got: { at: number; text: string }[] = [];
  const server = net.createServer((s) => s.on('data', (d: Buffer) => { got.push({ at: performance.now(), text: d.subarray(5).toString() }); s.write('k'); }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const hop = new DelayProxy(20000 + Math.floor(Math.random() * 20000), (server.address() as net.AddressInfo).port);
  hop.cancelDelayMs = 40;
  await hop.start();
  const c = net.connect({ host: '127.0.0.1', port: hop.port });
  await new Promise((r) => c.once('connect', r));
  const t0 = performance.now();
  c.write(packet('KILL QUERY 7'));
  await new Promise((r) => c.once('data', r));
  expect(got[0]!.at - t0).toBeGreaterThanOrEqual(38);
  expect([hop.killsSeen, hop.pending]).toEqual([1, 0]);
  c.destroy();
  await hop.stop();
  server.close();
});

test('which variants wait for the KILL answer', () => {
  expect((['F0', 'F1', 'F2', 'F3', 'F4', 'F5'] as const).filter(waits)).toEqual(['F1', 'F2', 'F4']);
});

const rows = (cells: string[], late: Partial<Record<string, number>> = {}, other = 0): Row[] =>
  cells.flatMap((cell) => ['F1', 'F2'].map((variant) => ({ cell, variant, sent: 10, late: late[variant] ?? 0, otherClientHits: cell === 'cross' ? other : 0 })));
const direct = (l: Partial<Record<string, number>> = {}): TargetRows => ({ target: 'direct-a', rows: rows(['sweep', 'idle'], l) });
const proxied = (l: Partial<Record<string, number>> = {}, other = 0): TargetRows => ({ target: 'proxysql-a', rows: rows(['sweep', 'idle', 'cross'], l, other) });

test('the frozen rule: (a), (b), (c) and incomplete', () => {
  const req = ['direct-a', 'proxysql-a'];
  expect(judge([direct(), proxied()], req).outcome).toBe('a');
  expect(judge([direct({ F1: 1 }), proxied({ F2: 1 })], req).outcome).toBe('b');
  const c = judge([direct(), proxied({}, 1)], req);
  expect([c.outcome, c.noSafeCancel, c.variant]).toEqual(['c', ['proxysql-a'], 'F1']);
  expect(judge([direct()], req).outcome).toBe('incomplete');
  const deaf = proxied();
  deaf.rows.push({ cell: 'reach', variant: 'F1', sent: 50, onTarget: 0, late: 0 });
  expect(judge([direct(), deaf], req).noSafeCancel).toEqual(['proxysql-a']);
  expect(score(proxied({}, 1), 'F1').late).toBe(1);
  expect(score({ target: 'proxysql-a', rows: rows(['sweep', 'idle']) }, 'F1').missing).toEqual(['cross']);
});
