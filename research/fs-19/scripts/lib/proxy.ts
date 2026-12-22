// TCP proxy with a settable one-way delay on every connection and an extra delay on CancelRequest connections only.
// Adapted from the idea of research/fs-06/scripts/lib/proxy.ts (rewritten: no message recording, only cancel events).
// A connection is a cancel connection when its first client bytes carry the code 80877102. Bytes are always delivered in
// order and before the close that follows them, as on a real network: a sender that closes right after writing still
// has its bytes delivered.
import net from 'node:net';

export const nowMs = (): number => performance.timeOrigin + performance.now();

export interface CancelEvent { receivedAt: number; forwardedAt?: number; serverClosedAt?: number; senderClosedAt?: number }

export class DelayProxy {
  delayMs = 0;
  cancelDelayMs = 0;
  cancels: CancelEvent[] = [];
  /** Cancel connections whose upstream side has not closed yet. */
  pendingCancels = 0;
  private server!: net.Server;
  private sockets = new Set<net.Socket>();
  constructor(readonly port: number, readonly targetPort: number, readonly listenHost = '127.0.0.1') {}

  start(): Promise<void> {
    this.server = net.createServer((c) => this.accept(c));
    return new Promise((res, rej) => { this.server.once('error', rej); this.server.listen(this.port, this.listenHost, () => res()); });
  }
  async stop(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((res) => this.server.close(() => res()));
  }

  private accept(down: net.Socket): void {
    const up = net.connect({ host: '127.0.0.1', port: this.targetPort });
    down.setNoDelay(true); up.setNoDelay(true);
    this.sockets.add(down); this.sockets.add(up);
    let ev: CancelEvent | null = null;
    let first = true;
    const pipe = (from: net.Socket, to: net.Socket, delay: () => number, onSent?: () => void) => {
      const q: { due: number; data: Buffer | null }[] = [];
      let timer: ReturnType<typeof setTimeout> | null = null;
      let ended = false;
      const pump = () => {
        timer = null;
        while (q.length) {
          const h = q[0]!;
          const wait = h.due - nowMs();
          if (wait > 0.2) { timer = setTimeout(pump, wait); return; }
          q.shift();
          if (h.data) { if (!to.destroyed) to.write(h.data); onSent?.(); } else to.end();
        }
      };
      const push = (data: Buffer | null) => { q.push({ due: nowMs() + delay(), data }); if (!timer) pump(); };
      const end = () => { if (!ended) { ended = true; push(null); } };
      return { push, end, from };
    };
    const c2s = pipe(down, up, () => this.delayMs + (ev ? this.cancelDelayMs : 0), () => { if (ev) ev.forwardedAt ??= nowMs(); });
    const s2c = pipe(up, down, () => this.delayMs);
    down.on('data', (d: Buffer) => {
      if (first) {
        first = false;
        if (d.length >= 8 && d.readInt32BE(4) === 80877102) { ev = { receivedAt: nowMs() }; this.cancels.push(ev); this.pendingCancels++; }
      }
      c2s.push(d);
    });
    up.on('data', (d: Buffer) => s2c.push(d));
    const downGone = () => { if (ev) ev.senderClosedAt ??= nowMs(); c2s.end(); };
    down.on('end', downGone);
    down.on('close', () => { downGone(); this.sockets.delete(down); });
    up.on('end', () => { if (ev) ev.serverClosedAt ??= nowMs(); s2c.end(); });
    let counted = false;
    up.on('close', () => {
      s2c.end(); this.sockets.delete(up);
      if (ev && !counted) { counted = true; this.pendingCancels--; }
    });
    down.on('error', () => { /* close follows */ });
    up.on('error', () => { /* close follows */ });
  }
}
