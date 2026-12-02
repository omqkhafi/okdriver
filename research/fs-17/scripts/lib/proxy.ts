// Recording TCP proxy that cuts a connection at a named point around COMMIT.
//
// DERIVED from research/fs-06/scripts/lib/proxy.ts at commit 5930580cd61a7bf5e03ab0f77f7c2f2320bf1d8d
// (blob f573e59747fbbeee1a187b7b2f02b175c11dac8c); not imported across study folders. Kept from it: the accept/pipe
// skeleton, the one-way delay by equal-duration timers (they fire in insertion order), and the PostgreSQL v3 framing
// (length-prefixed typed frames, untyped startup frame). Changed for FS-17 (each is a decision of this study):
//   1. the chunk-level pump is a frame-level pump, so one frame (COMMIT) can be held, dropped or delivered late;
//   2. a MySQL/MariaDB packet framer (3-byte length, 1-byte sequence) was added; the proxy is protocol-aware only
//      far enough to find COMMIT, the answer to it, and the Nth answer before it;
//   3. a Plan per connection names the cut point; a RunTrace per run records what the proxy saw and did;
//   4. connections on the clean port are plain byte pipes (no parsing, no plan), used for lookups and the truth path.
// The proxy shares no code with the clients (pg/*.ts, mysql.ts), so a client bug cannot hide itself from the trace.
import net from 'node:net';

export const nowMs = (): number => performance.timeOrigin + performance.now();

export type Point = 'before-commit' | 'commit-lost' | 'commit-late' | 'ok-dropped' | 'ok-delivered';
export type Protocol = 'pg' | 'mysql';

export interface Plan {
  runId: string;
  /** 'none' = observe only (cost measurement). */
  point: Point | 'none';
  /** commit-late: ms between the cut and the late forwarding of COMMIT. */
  lateMs: number;
  /** before-commit: number of server answers (PG ReadyForQuery after login; MySQL single-packet OK/ERR) after which the cut happens. */
  preCommit: number;
  /** pipelined shape (PG): before-commit cuts at the first command frame, nothing forwarded. */
  pipelined?: boolean;
}

export interface RunTrace {
  runId: string;
  point: Point | 'none';
  commitSeen: boolean;
  commitForwarded: boolean;
  /** server's answer to a forwarded COMMIT as the proxy parsed it */
  serverReply: 'ok' | 'error' | 'none';
  replyForwarded: boolean;
  cutBy: string;
  openedAt: number;
  commitSeenAt?: number;
  commitForwardedAt?: number;
  cutAt?: number;
  closedAt?: number;
}

export interface Chunk { t: number; conn: number; dir: 'c2s' | 's2c'; n: number }

interface Frame { bytes: Uint8Array; seq?: number; type?: string; sql?: string; tag?: string; cmdByte?: number; first?: number; untyped?: boolean }

const td = new TextDecoder();
const cstrAt = (b: Uint8Array, o: number): [string, number] => { let e = o; while (e < b.length && b[e] !== 0) e++; return [td.decode(b.subarray(o, e)), e + 1]; };
const normSql = (s: string): string => s.trim().replace(/;+\s*$/, '').trim().toUpperCase();
const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => { if (!a.length) return b; const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };

/** PostgreSQL v3 framer. c2s starts with an untyped startup-phase frame; both directions then carry typed frames. */
class PgFramer {
  private buf: Uint8Array = new Uint8Array(0);
  private untyped: boolean;
  constructor(private dir: 'c2s' | 's2c') { this.untyped = dir === 'c2s'; }
  push(chunk: Uint8Array): Frame[] {
    this.buf = concat(this.buf, chunk);
    const out: Frame[] = [];
    for (;;) {
      if (this.untyped) {
        if (this.buf.length < 4) break;
        const len = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength).getInt32(0);
        if (this.buf.length < len) break;
        out.push({ bytes: this.buf.slice(0, len), untyped: true });
        this.buf = this.buf.slice(len); this.untyped = false; continue;
      }
      if (this.buf.length < 5) break;
      const len = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength).getInt32(1);
      if (this.buf.length < 1 + len) break;
      const type = String.fromCharCode(this.buf[0]!);
      const bytes = this.buf.slice(0, 1 + len);
      this.buf = this.buf.slice(1 + len);
      const f: Frame = { bytes, type };
      const body = bytes.subarray(5);
      if (this.dir === 'c2s') {
        if (type === 'Q') f.sql = cstrAt(body, 0)[0];
        else if (type === 'P') f.sql = cstrAt(body, cstrAt(body, 0)[1])[0];
      } else if (type === 'C') f.tag = cstrAt(body, 0)[0];
      else if (type === 'Z') f.tag = String.fromCharCode(body[0]!);
      out.push(f);
    }
    return out;
  }
}

/** MySQL/MariaDB packet framer: 3-byte little-endian payload length, 1-byte sequence id, payload. */
class MyFramer {
  private buf: Uint8Array = new Uint8Array(0);
  push(chunk: Uint8Array): Frame[] {
    this.buf = concat(this.buf, chunk);
    const out: Frame[] = [];
    for (;;) {
      if (this.buf.length < 4) break;
      const len = this.buf[0]! | (this.buf[1]! << 8) | (this.buf[2]! << 16);
      if (this.buf.length < 4 + len) break;
      const bytes = this.buf.slice(0, 4 + len);
      this.buf = this.buf.slice(4 + len);
      out.push({ bytes, seq: bytes[3]!, first: len > 0 ? bytes[4]! : -1 });
    }
    return out;
  }
}

export class CutProxy {
  readonly traces = new Map<string, RunTrace>();
  readonly chunks: Chunk[] = [];
  recordChunks = false;
  private pending: Plan[] = [];
  private nextId = 1;
  private faultServer!: net.Server;
  private cleanServer!: net.Server;
  private sockets = new Set<net.Socket>();
  private open = 0;
  private idle: (() => void)[] = [];
  constructor(readonly o: { name: string; protocol: Protocol; faultPort: number; cleanPort: number; targetHost: string; targetPort: number; delayMs?: number }) {}

  /** The next connection accepted on the fault port gets this plan. */
  arm(plan: Plan): void {
    this.pending.length = 0; // runs are sequential: a plan left over from a connection that never arrived must not shift the next one
    this.pending.push(plan);
    this.traces.set(plan.runId, { runId: plan.runId, point: plan.point, commitSeen: false, commitForwarded: false, serverReply: 'none', replyForwarded: false, cutBy: '', openedAt: 0 });
  }

  start(): Promise<void> {
    this.faultServer = net.createServer((cli) => this.accept(cli, true));
    this.cleanServer = net.createServer((cli) => this.accept(cli, false));
    const listen = (s: net.Server, port: number) => new Promise<void>((res, rej) => { s.once('error', rej); s.listen(port, '127.0.0.1', () => res()); });
    return Promise.all([listen(this.faultServer, this.o.faultPort), listen(this.cleanServer, this.o.cleanPort)]).then(() => undefined);
  }
  async stop(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    await Promise.all([this.faultServer, this.cleanServer].map((s) => new Promise<void>((res) => s.close(() => res()))));
  }
  /** Resolves when every proxied connection has closed on both sides. */
  waitIdle(timeoutMs = 10000): Promise<boolean> {
    if (this.open === 0) return Promise.resolve(true);
    return new Promise((res) => { const t = setTimeout(() => res(false), timeoutMs); this.idle.push(() => { clearTimeout(t); res(true); }); });
  }
  private connClosed(): void { this.open--; if (this.open === 0) { const w = this.idle.splice(0); for (const f of w) f(); } }

  private send(to: net.Socket, bytes: Uint8Array, cb?: () => void): void {
    const d = this.o.delayMs ?? 0;
    if (d > 0) setTimeout(() => { if (!to.destroyed) to.write(bytes, cb); }, d);
    else if (!to.destroyed) to.write(bytes, cb);
  }

  private accept(cli: net.Socket, fault: boolean): void {
    const id = this.nextId++;
    const up = net.connect({ host: this.o.targetHost, port: this.o.targetPort });
    cli.setNoDelay(true); up.setNoDelay(true);
    this.sockets.add(cli); this.sockets.add(up);
    this.open++;
    const plan = fault ? this.pending.shift() ?? null : null;
    const trace = plan ? this.traces.get(plan.runId)! : null;
    if (trace) trace.openedAt = nowMs();
    let closedSides = 0;
    const sideClosed = () => { if (++closedSides === 2) { this.sockets.delete(cli); this.sockets.delete(up); if (trace) trace.closedAt = nowMs(); this.connClosed(); } };
    cli.on('close', sideClosed); up.on('close', sideClosed);
    if (!plan) {
      cli.on('error', () => { up.destroy(); }); up.on('error', () => { cli.destroy(); });
      cli.on('end', () => { up.end(); }); up.on('end', () => { cli.end(); });
      const rec = (dir: 'c2s' | 's2c', d: Buffer) => { if (this.recordChunks) this.chunks.push({ t: nowMs(), conn: id, dir, n: d.length }); };
      cli.on('data', (d: Buffer) => { rec('c2s', d); this.send(up, d); });
      up.on('data', (d: Buffer) => { rec('s2c', d); this.send(cli, d); });
      return;
    }
    this.frameMode(cli, up, plan, trace!, id);
  }

  private frameMode(cli: net.Socket, up: net.Socket, plan: Plan, trace: RunTrace, id: number): void {
    const pg = this.o.protocol === 'pg';
    const cf = pg ? new PgFramer('c2s') : new MyFramer();
    const sf = pg ? new PgFramer('s2c') : new MyFramer();
    let cmd = false;          // login finished
    let resp = 0;             // answers seen after login, before COMMIT
    let cut = false;
    let late = false;         // client side already gone, COMMIT held
    let held: Uint8Array[] = [];
    let awaitReply = false;   // COMMIT forwarded, its answer not yet seen
    let replyDone = false;
    let sawFirstCommand = false;
    const rec = (dir: 'c2s' | 's2c', n: number) => { if (this.recordChunks) this.chunks.push({ t: nowMs(), conn: id, dir, n }); };
    // close propagation: while the client side is deliberately gone (commit-late) the upstream stays open
    cli.on('error', () => { if (!late) up.destroy(); }); up.on('error', () => { cli.destroy(); });
    cli.on('end', () => { if (!late) up.end(); }); up.on('end', () => { cli.end(); });

    const doCut = (by: string) => {
      if (cut) return;
      cut = true; trace.cutBy = by; trace.cutAt = nowMs();
      cli.destroy();
      if (!late) up.destroy();
    };
    const isCommitStart = (f: Frame): boolean => {
      if (pg) return (f.type === 'Q' || f.type === 'P') && f.sql !== undefined && normSql(f.sql) === 'COMMIT';
      // MySQL: COM_QUERY (0x03) at sequence 0 after login
      if (!cmd || f.seq !== 0 || f.first !== 0x03) return false;
      return normSql(td.decode(f.bytes.subarray(5))) === 'COMMIT';
    };

    const onC2S = (f: Frame) => {
      if (cut) return;
      if (late) { held.push(f.bytes); return; }
      if (plan.pipelined && plan.point === 'before-commit' && cmd && !sawFirstCommand && (pg ? f.type !== undefined && f.untyped !== true : true)) {
        sawFirstCommand = true; doCut('before-first-command'); return;
      }
      if (isCommitStart(f)) {
        trace.commitSeen = true; trace.commitSeenAt = nowMs();
        if (plan.point === 'commit-lost') { doCut('commit-lost'); return; }
        if (plan.point === 'commit-late') {
          late = true; held.push(f.bytes);
          cli.destroy(); trace.cutBy = 'commit-late'; trace.cutAt = nowMs();
          setTimeout(() => {
            if (up.destroyed) return;
            trace.commitForwarded = true; trace.commitForwardedAt = nowMs(); awaitReply = true;
            for (const b of held) up.write(b);
            held = [];
            setTimeout(() => { up.destroy(); }, 3000).unref?.();
          }, plan.lateMs);
          return;
        }
        trace.commitForwarded = true; trace.commitForwardedAt = nowMs(); awaitReply = true;
      }
      this.send(up, f.bytes);
    };

    const onS2C = (f: Frame) => {
      if (cut && !late) return;
      if (awaitReply && !replyDone) {
        let kind: 'ok' | 'error' | 'more' = 'more';
        if (pg) { if (f.type === 'C') kind = f.tag === 'COMMIT' ? 'ok' : f.tag === 'ROLLBACK' ? 'error' : 'more'; else if (f.type === 'E') kind = 'error'; }
        else if (f.seq === 1) kind = f.first === 0x00 ? 'ok' : 'error';
        if (kind !== 'more') {
          trace.serverReply = kind; replyDone = !pg; // PG: the answer ends at Z
          if (late) { if (!pg) up.destroy(); return; }
          if (plan.point === 'ok-dropped') { doCut('ok-dropped'); return; }
          if (!pg) { trace.replyForwarded = true; cli.write(f.bytes, () => doCut('ok-delivered')); return; }
          trace.replyForwarded = true;
        }
        if (pg && f.type === 'Z') {
          replyDone = true;
          if (late) { up.destroy(); return; }
          cli.write(f.bytes, () => doCut('ok-delivered'));
          return;
        }
        if (late) return;
        this.send(cli, f.bytes);
        return;
      }
      if (late) return;
      this.send(cli, f.bytes);
      if (pg) {
        if (f.type === 'Z') {
          if (!cmd) { cmd = true; return; }
          resp++;
          if (plan.point === 'before-commit' && !plan.pipelined && resp === plan.preCommit) cli.write(new Uint8Array(0), () => doCut('before-commit'));
        }
      } else {
        if (!cmd) { if (f.first === 0x00 && (f.seq ?? 0) >= 2) cmd = true; return; }
        if (f.seq === 1 && (f.first === 0x00 || f.first === 0xff)) {
          resp++;
          if (plan.point === 'before-commit' && resp === plan.preCommit) cli.write(new Uint8Array(0), () => doCut('before-commit'));
        }
      }
    };

    cli.on('data', (d: Buffer) => { rec('c2s', d.length); for (const f of cf.push(d)) onC2S(f); });
    up.on('data', (d: Buffer) => { rec('s2c', d.length); for (const f of sf.push(d)) onS2C(f); });
  }
}

/** Client-side round trips for one connection and time window: runs of c2s chunks that are followed by s2c traffic. */
export function roundTrips(chunks: Chunk[], conn: number, t0: number, t1: number): number {
  let last: 'c2s' | 's2c' | null = null; let trips = 0; let pendingC2S = false;
  for (const c of chunks) {
    if (c.conn !== conn || c.t < t0 || c.t > t1) continue;
    if (c.dir === 'c2s') { if (last !== 'c2s') pendingC2S = true; }
    else if (pendingC2S) { trips++; pendingC2S = false; }
    last = c.dir;
  }
  return trips;
}
