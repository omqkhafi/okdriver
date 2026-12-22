// The driver under study: one connection over node:net with switchable liveness mechanisms, and a pool of
// one that queues waiters. It is research code and nothing in src/ imports it.
import net from 'node:net';
import { mysqlCodec, pgCodec, type Codec, type Engine, type Reply } from './wire.ts';

export interface Mechanisms {
  keepAliveMs?: number;
  readDeadlineMs?: number;
  idlePingMs?: number;
  /** Bound on TCP connect plus login, apart from the read deadline. */
  connectDeadlineMs?: number;
  acquirePing?: boolean;
  pingTimeoutMs: number;
  /** Planted control only: attach no 'error' listener. */
  noErrorListener?: boolean;
}

export const MECHANISMS: Record<string, Mechanisms> = {
  none: { pingTimeoutMs: 3000 },
  keepalive: { keepAliveMs: 5000, pingTimeoutMs: 3000 },
  deadline: { readDeadlineMs: 3000, pingTimeoutMs: 3000 },
  'idle-ping': { idlePingMs: 5000, pingTimeoutMs: 3000 },
  'acquire-ping': { acquirePing: true, pingTimeoutMs: 3000 },
  liveness: { connectDeadlineMs: 3000, keepAliveMs: 5000, idlePingMs: 5000, acquirePing: true, pingTimeoutMs: 3000 },
  'liveness+deadline': { connectDeadlineMs: 3000, keepAliveMs: 5000, idlePingMs: 5000, acquirePing: true, readDeadlineMs: 3000, pingTimeoutMs: 3000 },
  'planted-no-listener': { noErrorListener: true, pingTimeoutMs: 3000 },
  'planted-no-listener-keepalive': { noErrorListener: true, keepAliveMs: 5000, pingTimeoutMs: 3000 },
};

export class DeadPeerError extends Error {
  reason: string;
  constructor(reason: string) { super(`connection is dead: ${reason}`); this.name = 'DeadPeerError'; this.reason = reason; }
}

interface Pending { kind: Reply; resolve: () => void; reject: (e: Error) => void; timer?: ReturnType<typeof setTimeout> }

export interface Target { engine: Engine; host: string; port: number }

export class Conn {
  private sock!: net.Socket;
  private codec: Codec;
  private pending: Pending[] = [];
  private mech: Mechanisms;
  private deadline: ReturnType<typeof setTimeout> | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;
  dead: DeadPeerError | null = null;
  deadAt = 0;
  events: string[] = [];
  onDead: (e: DeadPeerError) => void = () => {};

  constructor(target: Target, mech: Mechanisms) {
    this.mech = mech;
    this.codec = target.engine === 'postgres' ? pgCodec('fs22', 'fs22') : mysqlCodec('fs22');
    this.target = target;
  }
  private target: Target;

  get inFlight(): number { return this.pending.filter((p) => p.kind !== 'ping').length; }

  connect(): Promise<void> {
    const login = this.expect('login');
    const s = net.connect({ host: this.target.host, port: this.target.port });
    this.sock = s;
    s.setNoDelay(true);
    s.on('connect', () => {
      this.events.push('connect');
      if (this.mech.keepAliveMs) s.setKeepAlive(true, this.mech.keepAliveMs);
      const hello = this.codec.hello();
      if (hello) this.write(hello);
    });
    s.on('data', (d: Buffer) => {
      if (this.dead) return;
      this.codec.push(d, () => this.pending[0]?.kind, (err) => this.answered(err), (b) => this.write(b));
      this.arm();
    });
    if (!this.mech.noErrorListener) s.on('error', (e: NodeJS.ErrnoException) => { this.events.push(`error:${e.code ?? e.message}`); this.die(`socket error ${e.code ?? e.message}`); });
    s.on('end', () => { this.events.push('end'); this.die('closed by peer'); });
    s.on('timeout', () => this.events.push('timeout'));
    s.on('close', (hadError) => { this.events.push(hadError ? 'close:error' : 'close'); this.die('socket closed'); });
    this.arm();
    if (this.mech.connectDeadlineMs) {
      const t = setTimeout(() => this.die('connect deadline'), this.mech.connectDeadlineMs);
      login.then(() => clearTimeout(t), () => clearTimeout(t));
    }
    return login;
  }

  query(sql: string): Promise<void> {
    if (this.dead) return Promise.reject(this.dead);
    const p = this.expect('query');
    this.write(this.codec.query(sql));
    // A write never postpones a running read deadline: only bytes from the peer do.
    if (this.deadline === undefined) this.arm();
    return p;
  }

  ping(): Promise<void> {
    if (this.dead) return Promise.reject(this.dead);
    const p = this.expect('ping');
    const entry = this.pending[this.pending.length - 1]!;
    entry.timer = setTimeout(() => this.die('ping timeout'), this.mech.pingTimeoutMs);
    this.write(this.codec.ping());
    return p;
  }

  destroy(): void { clearTimeout(this.deadline); clearTimeout(this.idle); this.sock?.destroy(); }

  private write(b: Uint8Array): void { if (!this.dead) this.sock.write(b); }

  private expect(kind: Reply): Promise<void> {
    clearTimeout(this.idle);
    return new Promise((resolve, reject) => this.pending.push({ kind, resolve, reject }));
  }

  private answered(error?: string): void {
    const p = this.pending.shift();
    if (!p) return;
    clearTimeout(p.timer);
    if (error) p.reject(new Error(error)); else p.resolve();
  }

  /** Restarts the read deadline while a reply is awaited, or the idle-ping timer when none is. */
  private arm(): void {
    clearTimeout(this.deadline);
    this.deadline = undefined;
    clearTimeout(this.idle);
    if (this.dead) return;
    const head = this.pending[0];
    if (head) {
      if (this.mech.readDeadlineMs && head.kind !== 'ping') this.deadline = setTimeout(() => this.die('read deadline'), this.mech.readDeadlineMs);
    } else if (this.mech.idlePingMs) {
      this.idle = setTimeout(() => { this.ping().catch(() => {}); }, this.mech.idlePingMs);
    }
  }

  private die(reason: string): void {
    if (this.dead) return;
    const error = new DeadPeerError(reason);
    this.dead = error;
    this.deadAt = Date.now();
    clearTimeout(this.deadline);
    clearTimeout(this.idle);
    this.sock.destroy();
    for (const p of this.pending.splice(0)) { clearTimeout(p.timer); p.reject(error); }
    this.onDead(error);
  }
}

interface Waiter { sql: string; resolve: () => void; reject: (e: Error) => void }

/** One connection, FIFO waiters, at most `depth` statements in flight. It never reconnects. */
export class Pool {
  private queue: Waiter[] = [];
  private running = 0;
  private opening = false;
  private pinging = false;
  private ready = false;
  private mech: Mechanisms;
  private depth: number;
  conn: Conn;

  constructor(target: Target, mech: Mechanisms, depth: number) {
    this.mech = mech;
    this.depth = depth;
    this.conn = new Conn(target, mech);
    this.conn.onDead = (e) => { for (const w of this.queue.splice(0)) w.reject(e); };
  }

  query(sql: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.conn.dead) return reject(this.conn.dead);
      this.queue.push({ sql, resolve, reject });
      this.pump();
    });
  }

  private pump(): void {
    if (this.conn.dead || this.pinging) return;
    if (!this.ready) {
      if (this.opening) return;
      this.opening = true;
      this.conn.connect().then(() => { this.ready = true; this.pump(); }, (e) => { for (const w of this.queue.splice(0)) w.reject(e); });
      return;
    }
    while (this.queue.length && this.running < this.depth) {
      if (this.mech.acquirePing && this.running === 0 && !this.acquired) {
        this.pinging = true;
        this.conn.ping().then(() => { this.pinging = false; this.acquired = true; this.pump(); }, () => { this.pinging = false; });
        return;
      }
      const w = this.queue.shift()!;
      this.running++;
      this.conn.query(w.sql).then(
        () => { this.running--; if (this.running === 0) this.acquired = false; w.resolve(); this.pump(); },
        (e) => { this.running--; w.reject(e); },
      );
    }
  }
  private acquired = false;
}
