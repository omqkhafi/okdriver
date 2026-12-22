// Minimal PostgreSQL v3 and MySQL client/server framing for FS-22: login without a password, one text query,
// and the protocol ping. Framing follows research/fs-06/scripts/lib/wire.ts; nothing is imported across folders.
export type Engine = 'postgres' | 'mysql' | 'mariadb';
const enc = new TextEncoder();

export const concat = (...parts: (Uint8Array | number[])[]): Uint8Array => {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const i32 = (v: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v); return b; };
const cstr = (s: string) => concat(enc.encode(s), [0]);
const pgTyped = (type: string, body: Uint8Array = new Uint8Array(0)) => concat([type.charCodeAt(0)], i32(body.length + 4), body);
const myPacket = (seq: number, body: Uint8Array) => concat([body.length & 255, (body.length >> 8) & 255, (body.length >> 16) & 255, seq], body);

export type Reply = 'query' | 'ping' | 'login';
/** Events a codec reports while bytes arrive: one `done` per awaited reply, in order. */
export interface Codec {
  /** Bytes to send as soon as TCP connects (PostgreSQL); MySQL waits for the server greeting. */
  hello(): Uint8Array | null;
  query(sql: string): Uint8Array;
  ping(): Uint8Array;
  /** `expect` is the kind of the oldest unanswered request. */
  push(chunk: Uint8Array, expect: () => Reply | undefined, done: (error?: string) => void, send: (b: Uint8Array) => void): void;
}

export function pgCodec(user: string, database: string): Codec {
  let buf = new Uint8Array(0);
  let error: string | undefined;
  return {
    hello() {
      const body = concat(i32(196608), cstr('user'), cstr(user), cstr('database'), cstr(database), [0]);
      return concat(i32(body.length + 4), body);
    },
    query: (sql) => pgTyped('Q', cstr(sql)),
    ping: () => pgTyped('S'),
    push(chunk, _expect, done) {
      buf = concat(buf, chunk) as Uint8Array<ArrayBuffer>;
      while (buf.length >= 5) {
        const len = new DataView(buf.buffer, buf.byteOffset + 1, 4).getInt32(0);
        if (buf.length < 1 + len) return;
        const type = String.fromCharCode(buf[0]!);
        const body = buf.subarray(5, 1 + len);
        buf = buf.slice(1 + len);
        if (type === 'E') error = new TextDecoder().decode(body).replaceAll('\0', ' ');
        else if (type === 'Z') { const e = error; error = undefined; done(e); }
      }
    },
  };
}

export function mysqlCodec(user: string): Codec {
  let buf = new Uint8Array(0);
  let greeted = false;
  let eofs = 0;
  let inRows = false;
  const finish = (done: (e?: string) => void, error?: string) => { eofs = 0; inRows = false; done(error); };
  return {
    hello: () => null,
    query: (sql) => myPacket(0, concat([3], enc.encode(sql))),
    ping: () => myPacket(0, new Uint8Array([0x0e])),
    push(chunk, expect, done, send) {
      buf = concat(buf, chunk) as Uint8Array<ArrayBuffer>;
      while (buf.length >= 4) {
        const len = buf[0]! | (buf[1]! << 8) | (buf[2]! << 16);
        if (buf.length < 4 + len) return;
        const seq = buf[3]!;
        const body = buf.subarray(4, 4 + len);
        buf = buf.slice(4 + len);
        const head = body[0];
        const errText = () => 'ERR ' + new TextDecoder().decode(body.subarray(3));
        if (expect() === 'login') {
          if (!greeted) {
            greeted = true;
            if (head === 0xff) { finish(done, errText()); continue; }
            // PROTOCOL_41 | LONG_PASSWORD | TRANSACTIONS | SECURE_CONNECTION | PLUGIN_AUTH; empty password.
            const caps = 0x1 | 0x200 | 0x2000 | 0x8000 | 0x80000;
            const head32 = new Uint8Array(32);
            const dv = new DataView(head32.buffer);
            dv.setUint32(0, caps, true); dv.setUint32(4, 1 << 24, true); head32[8] = 45;
            send(myPacket(seq + 1, concat(head32, cstr(user), [0], cstr('caching_sha2_password'))));
          } else if (head === 0x00) finish(done);
          else if (head === 0xfe) send(myPacket(seq + 1, new Uint8Array(0)));
          else if (head === 0xff) finish(done, errText());
          continue;
        }
        if (head === 0xff) { finish(done, errText()); continue; }
        if (!inRows) { if (head === 0x00) finish(done); else inRows = true; continue; }
        if (head === 0xfe && len < 9 && ++eofs === 2) finish(done);
      }
    },
  };
}
