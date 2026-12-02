// Recording TCP proxy that cuts a replication connection by transaction state. Skeleton (accept/pipe, frame-level pump, per-connection
// plan and trace) from research/fs-17/scripts/lib/proxy.ts at 06ce59c9a4489ef3c3e47da212ba948c180727a7; rewritten for FS-11.
// It has its own parsers (no code shared with the readers), so a reader bug cannot hide itself from the trace.
import net from 'node:net';
import type { Engine } from './types.ts';

export type CutClass = 'before-commit' | 'mid-txn' | 'after-commit' | 'random';
export type Observed = 'before-commit' | 'mid-txn' | 'after-commit' | 'between' | 'random';
export interface Plan { cls: CutClass; commits: number; extra: number }
export interface ConnTrace {
  index: number; streamFrames: number; commitFrames: number; beginFrames: number; heartbeatFrames: number; relationFrames: number;
  cut: null | { planned: CutClass; observed: Observed; inTxn: boolean; commitsBefore: number };
  acks: number; lastFlush: string | null; streaming: boolean; reachedEnd: boolean;
}
type Cls = 'begin' | 'commit' | 'heartbeat' | 'relation' | 'other';
interface Frame { bytes: Buffer; cls?: Cls }

const concat = (a: Buffer, b: Buffer) => (a.length ? Buffer.concat([a, b]) : b);

class PgFramer {
  private buf: Buffer = Buffer.alloc(0);
  constructor(private untyped: boolean) {}
  push(c: Buffer): Buffer[] {
    this.buf = concat(this.buf, c); const out: Buffer[] = [];
    for (;;) {
      if (this.untyped) { if (this.buf.length < 4) break; const len = this.buf.readInt32BE(0); if (this.buf.length < len) break; out.push(this.buf.subarray(0, len)); this.buf = this.buf.subarray(len); this.untyped = false; continue; }
      if (this.buf.length < 5) break; const len = this.buf.readInt32BE(1); if (this.buf.length < 1 + len) break;
      out.push(this.buf.subarray(0, 1 + len)); this.buf = this.buf.subarray(1 + len);
    }
    return out;
  }
}
class MyFramer {
  private buf: Buffer = Buffer.alloc(0);
  push(c: Buffer): Buffer[] {
    this.buf = concat(this.buf, c); const out: Buffer[] = [];
    for (;;) { if (this.buf.length < 4) break; const len = this.buf.readUIntLE(0, 3); if (this.buf.length < 4 + len) break; out.push(this.buf.subarray(0, 4 + len)); this.buf = this.buf.subarray(4 + len); }
    return out;
  }
}

function classifyPg(f: Buffer): { cls: Cls; stream: boolean } {
  if (f[0] === 0x57) return { cls: 'other', stream: false }; // CopyBothResponse: the stream starts after it
  if (f[0] !== 0x64) return { cls: 'other', stream: false };
  const tag = f[5]; // CopyData body[0]
  if (tag === 0x6b) return { cls: 'heartbeat', stream: true };
  if (tag !== 0x77) return { cls: 'other', stream: true };
  const t = f[5 + 25];
  return { cls: t === 0x42 ? 'begin' : t === 0x43 ? 'commit' : t === 0x52 ? 'relation' : 'other', stream: true };
}
function classifyMy(f: Buffer): { cls: Cls; stream: boolean } {
  const p = f.subarray(4);
  if (p[0] !== 0x00 || p.length < 20) return { cls: 'other', stream: true };
  const type = p[5];
  if (type === 33 || type === 34 || type === 162) return { cls: 'begin', stream: true };
  if (type === 16) return { cls: 'commit', stream: true };
  if (type === 27 || type === 41) return { cls: 'heartbeat', stream: true };
  if (type === 2) {
    // QUERY: 19-byte header after the 0x00, then thread(4) exec(4) dblen(1) err(2) svlen(2) sv db\0 sql
    const b = p.subarray(1); const dbl = b[19 + 8]!; const sv = b.readUInt16LE(19 + 8 + 1 + 2);
    const sql = b.subarray(19 + 13 + sv + dbl + 1).toString('utf8');
    return { cls: sql.startsWith('BEGIN') && sql.length <= 9 ? 'other' : 'commit', stream: true }; // up to 4 checksum bytes may follow the text; // COMMIT, or a DDL query, which is a transaction of its own and ends it
  }
  return { cls: 'other', stream: true };
}

export class CutProxy {
  traces: ConnTrace[] = [];
  private plan: Plan | null = null;
  private frozen = false;
  private server!: net.Server;
  private socks = new Set<net.Socket>();
  constructor(private upstreamPort: number, private engine: Engine) {}

  listen(): Promise<number> {
    return new Promise((res) => {
      this.server = net.createServer((c) => this.onClient(c));
      this.server.listen(0, '127.0.0.1', () => res((this.server.address() as net.AddressInfo).port));
    });
  }
  /** The plan applies to the next connection that starts streaming. */
  arm(plan: Plan | null): void { this.plan = plan; }
  /** Stops forwarding server-to-client frames, so counts taken on both sides cover the same set. */
  freeze(): void { this.frozen = true; }
  close(): void { for (const s of this.socks) s.destroy(); this.server.close(); }

  private onClient(client: net.Socket): void {
    const up = net.connect({ host: '127.0.0.1', port: this.upstreamPort });
    client.setNoDelay(true); up.setNoDelay(true);
    this.socks.add(client); this.socks.add(up);
    const plan = this.plan; this.plan = null;
    const tr: ConnTrace = { index: this.traces.length, streamFrames: 0, commitFrames: 0, beginFrames: 0, heartbeatFrames: 0, relationFrames: 0, cut: null, acks: 0, lastFlush: null, streaming: false, reachedEnd: false };
    this.traces.push(tr);
    const pg = this.engine === 'postgres';
    const s2c = pg ? new PgFramer(false) : new MyFramer();
    const c2s = pg ? new PgFramer(true) : new MyFramer();
    let cut = false;
    let inTxn = false; let framesInTxn = 0; let lastWasCommit = false; let streamStarted = !pg ? false : false;
    const doCut = (observed: Observed) => {
      if (cut) return; cut = true;
      tr.cut = { planned: plan!.cls, observed, inTxn, commitsBefore: tr.commitFrames };
      client.destroy(); up.destroy();
    };
    client.on('data', (d: Buffer) => {
      for (const f of c2s.push(d)) {
        if (pg) { if (f[0] === 0x64 && f[5] === 0x72) { tr.acks++; tr.lastFlush = lsn(f.readBigUInt64BE(5 + 9)); } }
        else if (f.length > 4 && f[3] === 0 && (f[4] === 0x12 || f[4] === 0x1e)) streamStarted = true;
      }
      if (!cut) up.write(d);
    });
    up.on('data', (d: Buffer) => {
      for (const f of s2c.push(d)) {
        if (cut || this.frozen) return;
        const k = pg ? classifyPg(f) : classifyMy(f);
        if (pg && f[0] === 0x57) streamStarted = true;
        if (!streamStarted || !k.stream) { client.write(f); continue; }
        tr.streaming = true;
        // decide before forwarding
        if (plan) {
          if (plan.cls === 'before-commit' && k.cls === 'commit' && tr.commitFrames === plan.commits) { doCut('before-commit'); return; }
          if (plan.cls === 'mid-txn' && inTxn && tr.commitFrames >= plan.commits && framesInTxn >= plan.extra) { doCut(k.cls === 'commit' ? 'before-commit' : 'mid-txn'); return; }
          if (plan.cls === 'random' && tr.streamFrames >= plan.extra) { doCut(inTxn ? (k.cls === 'commit' ? 'before-commit' : 'mid-txn') : lastWasCommit ? 'after-commit' : 'between'); return; }
        }
        client.write(f);
        tr.streamFrames++;
        if (k.cls === 'begin') { tr.beginFrames++; inTxn = true; framesInTxn = 1; lastWasCommit = false; }
        else if (k.cls === 'commit') {
          tr.commitFrames++; inTxn = false; framesInTxn = 0; lastWasCommit = true;
          if (plan && plan.cls === 'after-commit' && tr.commitFrames === plan.commits + 1) { doCut('after-commit'); return; }
        } else { if (k.cls === 'heartbeat') tr.heartbeatFrames++; if (k.cls === 'relation') tr.relationFrames++; if (inTxn) framesInTxn++; lastWasCommit = false; }
      }
    });
    const end = (from: net.Socket, to: net.Socket) => { from.on('close', () => to.destroy()); from.on('error', () => to.destroy()); };
    end(client, up); end(up, client);
    client.on('close', () => { this.socks.delete(client); }); up.on('close', () => { this.socks.delete(up); });
  }
}

const lsn = (n: bigint) => `${(n >> 32n).toString(16).toUpperCase()}/${(n & 0xffffffffn).toString(16).toUpperCase()}`;
