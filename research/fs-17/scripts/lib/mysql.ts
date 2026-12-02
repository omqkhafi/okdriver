// Minimal MySQL/MariaDB client for FS-17: handshake v10, empty-password login (the study's throwaway containers use
// accounts without a password), COM_QUERY with the text protocol, and OK-packet session-state tracking (GTIDs and tracked
// system variables). Written for this study, no code copied. The recording proxy parses packets with its own framer.
import net from 'node:net';

const CLIENT_LONG_PASSWORD = 1, CLIENT_LONG_FLAG = 4, CLIENT_PROTOCOL_41 = 512, CLIENT_TRANSACTIONS = 8192;
const CLIENT_SECURE_CONNECTION = 32768, CLIENT_PLUGIN_AUTH = 1 << 19, CLIENT_SESSION_TRACK = 1 << 23;
const SERVER_SESSION_STATE_CHANGED = 0x4000;
const enc = new TextEncoder(), dec = new TextDecoder();

export class MyClosed extends Error {}
export class MyError extends Error { constructor(readonly code: number, readonly sqlState: string, msg: string) { super(`${code} ${sqlState} ${msg}`); } }

export interface OkInfo { affected: number; status: number; warnings: number; gtids: string[]; vars: [string, string][] }
export interface QueryResult { ok: OkInfo | null; rows: (string | null)[][]; columns: number }

const lenenc = (b: Uint8Array, o: number): [number, number] => {
  const f = b[o]!;
  if (f < 0xfb) return [f, o + 1];
  if (f === 0xfc) return [b[o + 1]! | (b[o + 2]! << 8), o + 3];
  if (f === 0xfd) return [b[o + 1]! | (b[o + 2]! << 8) | (b[o + 3]! << 16), o + 4];
  if (f === 0xfe) return [Number(new DataView(b.buffer, b.byteOffset + o + 1, 8).getBigUint64(0, true)), o + 9];
  throw new Error('bad length-encoded integer');
};
const lenencStr = (b: Uint8Array, o: number): [string, number] => { const [n, p] = lenenc(b, o); return [dec.decode(b.subarray(p, p + n)), p + n]; };

export function parseOk(p: Uint8Array): OkInfo {
  let o = 1;
  let [affected, o1] = lenenc(p, o); o = o1;
  [, o1] = lenenc(p, o); o = o1; // last insert id
  const status = p[o]! | (p[o + 1]! << 8); o += 2;
  const warnings = p[o]! | (p[o + 1]! << 8); o += 2;
  const gtids: string[] = []; const vars: [string, string][] = [];
  if (o < p.length) {
    const [, o2] = lenencStr(p, o); o = o2; // info
    if ((status & SERVER_SESSION_STATE_CHANGED) && o < p.length) {
      const [total, o3] = lenenc(p, o); o = o3;
      const end = o + total;
      while (o < end) {
        const type = p[o]!; o++;
        const [dlen, o4] = lenenc(p, o); o = o4;
        const data = p.subarray(o, o + dlen); o += dlen;
        if (type === 0) { const [k, a] = lenencStr(data, 0); const [v] = lenencStr(data, a); vars.push([k, v]); }
        else if (type === 3) { const [g] = lenencStr(data, 1); gtids.push(g); }
      }
    }
  }
  return { affected, status, warnings, gtids, vars };
}

export interface MyOptions { host: string; port: number; user: string; connectTimeoutMs?: number }

export class MyConn {
  private sock!: net.Socket;
  private buf: Uint8Array = new Uint8Array(0);
  private inbox: { seq: number; payload: Uint8Array }[] = [];
  private wake: (() => void) | null = null;
  ended = false;
  endError: string | null = null;
  connectionId = 0;
  serverVersion = '';
  authPlugin = '';
  /** Every OK packet's tracked GTIDs / variables since the last reset, in order. */
  trackedGtids: string[] = [];
  trackedVars: [string, string][] = [];
  okCount = 0;

  static async connect(o: MyOptions): Promise<MyConn> { const c = new MyConn(); await c.open(o); return c; }

  private notify() { const w = this.wake; this.wake = null; w?.(); }
  private onData(d: Buffer) {
    const nb = new Uint8Array(this.buf.length + d.length); nb.set(this.buf); nb.set(d, this.buf.length); this.buf = nb;
    for (;;) {
      if (this.buf.length < 4) break;
      const len = this.buf[0]! | (this.buf[1]! << 8) | (this.buf[2]! << 16);
      if (this.buf.length < 4 + len) break;
      this.inbox.push({ seq: this.buf[3]!, payload: this.buf.slice(4, 4 + len) });
      this.buf = this.buf.slice(4 + len);
    }
    this.notify();
  }
  private async next(timeoutMs: number): Promise<{ seq: number; payload: Uint8Array }> {
    const deadline = performance.now() + timeoutMs;
    for (;;) {
      const m = this.inbox.shift();
      if (m) return m;
      if (this.ended) throw new MyClosed(this.endError ?? 'connection closed');
      const left = deadline - performance.now();
      if (left <= 0) throw new Error('timeout');
      await new Promise<void>((res) => { this.wake = res; setTimeout(res, left); });
    }
  }
  private writePacket(seq: number, payload: Uint8Array): void {
    const out = new Uint8Array(4 + payload.length);
    out[0] = payload.length & 0xff; out[1] = (payload.length >> 8) & 0xff; out[2] = (payload.length >> 16) & 0xff; out[3] = seq & 0xff;
    out.set(payload, 4);
    if (this.ended || this.sock.destroyed) throw new MyClosed('write on closed connection');
    this.sock.write(out);
  }

  private async open(o: MyOptions): Promise<void> {
    this.sock = await new Promise<net.Socket>((res, rej) => {
      const s = net.connect({ host: o.host, port: o.port });
      s.setNoDelay(true);
      const to = setTimeout(() => { s.destroy(); rej(new Error('connect timeout')); }, o.connectTimeoutMs ?? 10000);
      s.once('connect', () => { clearTimeout(to); res(s); });
      s.once('error', (e) => { clearTimeout(to); rej(e); });
    });
    this.sock.on('data', (d: Buffer) => this.onData(d));
    this.sock.on('close', () => { this.ended = true; this.notify(); });
    this.sock.on('error', (e) => { this.endError = String(e.message ?? e); this.ended = true; this.notify(); });
    this.sock.on('end', () => { this.ended = true; this.notify(); });

    const g = await this.next(o.connectTimeoutMs ?? 15000);
    const p = g.payload;
    if (p[0] === 0xff) throw new MyError(0, '', 'server refused the connection: ' + dec.decode(p.subarray(3)));
    if (p[0] !== 10) throw new Error('unsupported handshake protocol ' + p[0]);
    let off = 1; let e = off; while (p[e] !== 0) e++;
    this.serverVersion = dec.decode(p.subarray(off, e)); off = e + 1;
    this.connectionId = new DataView(p.buffer, p.byteOffset + off, 4).getUint32(0, true);
    // the plugin name is the last NUL-terminated string
    let end = p.length; if (p[end - 1] === 0) end--;
    let s = end; while (s > 0 && p[s - 1] !== 0) s--;
    this.authPlugin = dec.decode(p.subarray(s, end));

    const caps = CLIENT_LONG_PASSWORD | CLIENT_LONG_FLAG | CLIENT_PROTOCOL_41 | CLIENT_TRANSACTIONS | CLIENT_SECURE_CONNECTION | CLIENT_PLUGIN_AUTH | CLIENT_SESSION_TRACK;
    const user = enc.encode(o.user); const plugin = enc.encode(this.authPlugin);
    const resp = new Uint8Array(32 + user.length + 1 + 1 + plugin.length + 1);
    const dv = new DataView(resp.buffer);
    dv.setUint32(0, caps, true); dv.setUint32(4, 1 << 24, true); resp[8] = 45; // utf8mb4_general_ci
    resp.set(user, 32); // 23 reserved zero bytes, then user, NUL, auth length 0 (empty password), plugin, NUL
    resp[32 + user.length + 1] = 0;
    resp.set(plugin, 32 + user.length + 2);
    this.writePacket(1, resp);
    for (;;) {
      const r = await this.next(o.connectTimeoutMs ?? 15000);
      const f = r.payload[0];
      if (f === 0x00) return;
      if (f === 0xff) throw this.err(r.payload);
      if (f === 0xfe) { this.writePacket(r.seq + 1, new Uint8Array(0)); continue; } // auth switch: empty password answers with an empty response
      if (f === 0x01) { if (r.payload[1] === 0x03) continue; throw new Error('server asked for full authentication: the study accounts have no password'); }
      throw new Error('unexpected packet during login: ' + f);
    }
  }

  private err(p: Uint8Array): MyError {
    const code = p[1]! | (p[2]! << 8);
    let o = 3; let state = '';
    if (p[o] === 0x23) { state = dec.decode(p.subarray(o + 1, o + 6)); o += 6; }
    return new MyError(code, state, dec.decode(p.subarray(o)));
  }

  /** COM_QUERY, text protocol. Throws MyClosed if the connection ends before the answer is complete, MyError on ERR. */
  async query(sql: string, timeoutMs = 10000): Promise<QueryResult> {
    this.writePacket(0, new Uint8Array([0x03, ...enc.encode(sql)]));
    const first = await this.next(timeoutMs);
    const f = first.payload[0];
    if (f === 0xff) throw this.err(first.payload);
    if (f === 0x00) { const ok = parseOk(first.payload); this.noteOk(ok); return { ok, rows: [], columns: 0 }; }
    const [ncols] = lenenc(first.payload, 0);
    for (let i = 0; i < ncols; i++) await this.next(timeoutMs);
    const eof = await this.next(timeoutMs); if (eof.payload[0] !== 0xfe) throw new Error('expected EOF after column definitions');
    const rows: (string | null)[][] = [];
    for (;;) {
      const r = await this.next(timeoutMs);
      const p = r.payload;
      if (p[0] === 0xfe && p.length < 9) return { ok: null, rows, columns: ncols };
      if (p[0] === 0xff) throw this.err(p);
      const row: (string | null)[] = []; let o = 0;
      for (let i = 0; i < ncols; i++) {
        if (p[o] === 0xfb) { row.push(null); o++; } else { const [s, n] = lenencStr(p, o); row.push(s); o = n; }
      }
      rows.push(row);
    }
  }
  private noteOk(ok: OkInfo) { this.okCount++; for (const g of ok.gtids) this.trackedGtids.push(g); for (const v of ok.vars) this.trackedVars.push(v); }

  close(): void { try { if (!this.ended) this.writePacket(0, new Uint8Array([0x01])); } catch { /* ignore */ } try { this.sock.destroy(); } catch { /* ignore */ } this.ended = true; }
  destroy(): void { try { this.sock.destroy(); } catch { /* ignore */ } this.ended = true; }
}
