// Hermetic tests of the study harness: no database, only a local TCP server. `bun test research/fs-22`.
import { afterEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import { DeadPeerError, MECHANISMS, Pool, type Mechanisms } from './lib/conn.ts';
import { ROOT } from './lib/paths.ts';

const servers: net.Server[] = [];
const sockets: net.Socket[] = [];
afterEach(() => { for (const s of sockets.splice(0)) s.destroy(); for (const s of servers.splice(0)) s.close(); });

/** A PostgreSQL-shaped peer: answers the startup and then `answers` queries with ReadyForQuery, then is silent. */
function peer(answers: number, everyMs?: number): Promise<number> {
  const readyForQuery = new Uint8Array([0x5a, 0, 0, 0, 5, 0x49]);
  const server = net.createServer((c) => {
    sockets.push(c);
    c.on('error', () => {});
    let n = 0;
    c.on('data', () => {
      if (n++ <= answers) c.write(readyForQuery);
      else if (everyMs) setTimeout(() => c.write(readyForQuery), everyMs);
    });
  });
  servers.push(server);
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res((server.address() as net.AddressInfo).port)));
}
const mech = (over: Partial<Mechanisms>): Mechanisms => ({ pingTimeoutMs: 100, ...over });
const settled = (p: Promise<void>) => p.then(() => 'ok', (e: unknown) => (e instanceof DeadPeerError ? e.reason : String(e)));

describe('fs-22 harness', () => {
  test('a read deadline settles the caller in flight and every waiter with the typed error', async () => {
    const pool = new Pool({ engine: 'postgres', host: '127.0.0.1', port: await peer(0) }, mech({ readDeadlineMs: 100 }), 1);
    const all = await Promise.all([1, 2, 3].map(() => settled(pool.query('select 1'))));
    expect(all).toEqual(['read deadline', 'read deadline', 'read deadline']);
  });

  test('a later write does not postpone the read deadline', async () => {
    const pool = new Pool({ engine: 'postgres', host: '127.0.0.1', port: await peer(0) }, mech({ readDeadlineMs: 800 }), 4);
    const started = Date.now();
    const first = settled(pool.query('select 1'));
    await Bun.sleep(500);
    const second = settled(pool.query('select 1'));
    expect([await first, await second]).toEqual(['read deadline', 'read deadline']);
    expect(Date.now() - started).toBeLessThan(1150);
  });

  test('the ping before a statement finds a silent peer', async () => {
    const pool = new Pool({ engine: 'postgres', host: '127.0.0.1', port: await peer(0) }, mech({ acquirePing: true }), 1);
    expect(await settled(pool.query('select 1'))).toBe('ping timeout');
  });

  test('without a mechanism a silent peer leaves the caller unsettled', async () => {
    const pool = new Pool({ engine: 'postgres', host: '127.0.0.1', port: await peer(0) }, MECHANISMS.none!, 1);
    const outcome = await Promise.race([settled(pool.query('select 1')), Bun.sleep(300).then(() => 'unsettled')]);
    expect(outcome).toBe('unsettled');
    pool.conn.destroy();
  });

  test('rules.json and protocol.json are the frozen ones', () => {
    const sha = (f: string) => createHash('sha256').update(readFileSync(ROOT + f)).digest('hex');
    expect(readFileSync(ROOT + 'results/rules.sha256', 'utf8')).toBe(`${sha('rules.json')}  rules.json\n${sha('protocol.json')}  protocol.json\n`);
  });
});
