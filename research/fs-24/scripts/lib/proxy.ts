// TCP hop that delays only KILL packets (and the processlist lookup of the query-id variants), in order.
// Adapted from research/fs-19/scripts/lib/proxy.ts. The hop sits where the KILL reaches the server: client to server
// when direct, proxy to server behind ProxySQL or MaxScale. Plaintext only.
import net from 'node:net';

export const nowMs = (): number => performance.timeOrigin + performance.now();
/** A COM_QUERY that starts with KILL, or with the lookup's marker comment. */
export function isCancelPacket(d: Buffer): boolean {
  return d.length > 5 && d[3] === 0 && d[4] === 3 && /^\s*(kill\b|\/\*okl\*\/)/i.test(d.subarray(5, 40).toString('latin1'));
}

export class DelayProxy {
  cancelDelayMs = 0;
  /** KILL statements seen (not lookups). */
  killsSeen = 0;
  /** Delayed packets not yet answered by the server. */
  pending = 0;
  private server!: net.Server;
  private sockets = new Set<net.Socket>();
  constructor(readonly port: number, readonly targetPort: number) {}

  start(): Promise<void> {
    this.server = net.createServer((c) => this.accept(c));
    return new Promise((res, rej) => { this.server.once('error', rej); this.server.listen(this.port, '127.0.0.1', () => res()); });
  }
  async stop(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((res) => this.server.close(() => res()));
  }

  private accept(down: net.Socket): void {
    const up = net.connect({ host: '127.0.0.1', port: this.targetPort });
    down.setNoDelay(true); up.setNoDelay(true);
    this.sockets.add(down); this.sockets.add(up);
    const q: { due: number; data: Buffer | null }[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let waiting = 0; // cancel packets on this connection without an answer
    const pump = () => {
      timer = null;
      while (q.length) {
        const h = q[0]!;
        const wait = h.due - nowMs();
        if (wait > 0.2) { timer = setTimeout(pump, wait); return; }
        q.shift();
        if (h.data) { if (!up.destroyed) up.write(h.data); } else up.end();
      }
    };
    const push = (data: Buffer | null, delay: number) => { q.push({ due: nowMs() + delay, data }); if (!timer) pump(); };
    let ended = false;
    const end = () => { if (!ended) { ended = true; push(null, 0); } };
    down.on('data', (d: Buffer) => {
      const cancel = isCancelPacket(d);
      if (cancel) { waiting++; this.pending++; if (/^\s*kill/i.test(d.subarray(5, 40).toString('latin1'))) this.killsSeen++; }
      push(d, cancel ? this.cancelDelayMs : 0);
    });
    const answered = () => { if (waiting > 0) { waiting--; this.pending--; } };
    up.on('data', (d: Buffer) => { answered(); if (!down.destroyed) down.write(d); });
    down.on('end', end);
    down.on('close', () => { end(); this.sockets.delete(down); });
    up.on('close', () => { while (waiting) answered(); down.end(); this.sockets.delete(up); });
    down.on('error', () => {});
    up.on('error', () => {});
  }
}
