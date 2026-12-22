// TCP fault proxy, run under Node. One listener per case. Commands on stdin, one JSON object per line.
// The byte-forwarding skeleton follows research/fs-06/scripts/lib/proxy.ts; nothing is imported from it.
import net from 'node:net';
import { createInterface } from 'node:readline';

type Mode = 'pass' | 'stall' | 'rst' | 'fin';
interface Lane { server: net.Server; mode: Mode; pairs: [net.Socket, net.Socket | null][] }
const lanes = new Map<number, Lane>();

const apply = (client: net.Socket, upstream: net.Socket | null, mode: Mode) => {
  if (mode === 'rst') { client.resetAndDestroy(); upstream?.destroy(); }
  else if (mode === 'fin') { client.destroy(); upstream?.destroy(); }
};

function listen(port: number, host: string, upstreamPort: number): Promise<void> {
  const lane: Lane = { server: null as unknown as net.Server, mode: 'pass', pairs: [] };
  lane.server = net.createServer((client) => {
    client.on('error', () => {});
    if (lane.mode === 'rst' || lane.mode === 'fin') return apply(client, null, lane.mode);
    if (lane.mode === 'stall') { lane.pairs.push([client, null]); client.resume(); return; }
    const up = net.connect({ host, port: upstreamPort });
    up.on('error', () => client.destroy());
    lane.pairs.push([client, up]);
    client.on('data', (d) => { if (lane.mode === 'pass') up.write(d); });
    up.on('data', (d) => { if (lane.mode === 'pass') client.write(d); });
    client.on('close', () => up.destroy());
    up.on('close', () => { if (lane.mode === 'pass') client.destroy(); });
  });
  lanes.set(port, lane);
  return new Promise((res) => lane.server.listen(port, '127.0.0.1', () => res()));
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  const c = JSON.parse(line) as { cmd: 'listen' | 'fault' | 'reset'; lanes?: [number, string, number][]; ports?: number[]; mode?: Mode };
  if (c.cmd === 'listen') await Promise.all(c.lanes!.map(([p, h, u]) => listen(p, h, u)));
  else if (c.cmd === 'fault') {
    for (const p of c.ports!) {
      const lane = lanes.get(p)!;
      lane.mode = c.mode!;
      for (const [client, up] of lane.pairs) apply(client, up, c.mode!);
    }
  } else {
    for (const lane of lanes.values()) { lane.server.close(); for (const [a, b] of lane.pairs) { a.destroy(); b?.destroy(); } }
    lanes.clear();
  }
  process.stdout.write('OK\n');
});
