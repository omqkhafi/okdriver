// The baseline: a direct PostgreSQL client for one statement, `SELECT $1::int8`, sharing nothing with src/.
// Adapted from research/fs-01c/scripts/direct-pg.ts, made leaner so that the gate is not lenient: it reads in
// place through onread, writes the value straight into the request and returns the bare bigint.
import net from "node:net";

const PARSE = Buffer.from("SELECT $1::int8\0", "latin1");
const HEAD = Buffer.concat([Buffer.from([0x50, 0, 0, 0, 0, 0]), PARSE, Buffer.from([0, 0])]);
HEAD.writeUInt32BE(HEAD.length - 1, 1);
const TAIL = Buffer.from([0x44, 0, 0, 0, 6, 0x50, 0, 0x45, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0x53, 0, 0, 0, 4]);

function request(value: string): Buffer {
  const bind = 4 + 1 + 1 + 2 + 2 + 2 + 4 + value.length + 2 + 2;
  const out = Buffer.allocUnsafe(HEAD.length + 1 + bind + TAIL.length);
  let o = HEAD.copy(out, 0);
  out[o++] = 0x42;
  o = out.writeUInt32BE(bind, o);
  out[o++] = 0;
  out[o++] = 0;
  o = out.writeUInt16BE(1, o);
  o = out.writeUInt16BE(0, o);
  o = out.writeUInt16BE(1, o);
  o = out.writeUInt32BE(value.length, o);
  o += out.write(value, o, "latin1");
  o = out.writeUInt16BE(1, o);
  o = out.writeUInt16BE(0, o);
  TAIL.copy(out, o);
  return out;
}

export class DirectPg {
  private socket!: net.Socket;
  private readonly read = Buffer.allocUnsafe(65536);
  private carry: Buffer | null = null;
  private value = 0n;
  private done!: (v: bigint) => void;
  private fail!: (e: Error) => void;
  private error: Error | undefined;
  private readonly keep = (resolve: (v: bigint) => void, reject: (e: Error) => void): void => {
    this.done = resolve;
    this.fail = reject;
  };

  static async connect(host: string, port: number, user: string, database: string): Promise<DirectPg> {
    const c = new DirectPg();
    const ready = new Promise<bigint>(c.keep);
    c.socket = net.connect({ host, port, onread: { buffer: c.read, callback: (n) => (c.receive(n), true) } });
    c.socket.setNoDelay(true);
    c.socket.on("error", (e) => c.fail(e));
    await new Promise<void>((resolve) => c.socket.once("connect", resolve));
    const body = Buffer.from(`user\0${user}\0database\0${database}\0client_encoding\0UTF8\0\0`, "latin1");
    const startup = Buffer.alloc(8 + body.length);
    startup.writeUInt32BE(startup.length, 0);
    startup.writeUInt32BE(196608, 4);
    body.copy(startup, 8);
    c.socket.write(startup);
    await ready;
    return c;
  }

  private receive(n: number): void {
    let b: Buffer = this.read;
    let end = n;
    if (this.carry !== null) {
      b = Buffer.concat([this.carry, this.read.subarray(0, n)]);
      end = b.length;
      this.carry = null;
    }
    let off = 0;
    while (end - off >= 5) {
      const length = b.readUInt32BE(off + 1);
      if (end - off - 1 < length) break;
      const type = b[off];
      if (type === 0x44) this.value = BigInt(b.toString("latin1", off + 11, off + 11 + b.readInt32BE(off + 7)));
      else if (type === 0x45) this.error = new Error("server error");
      else if (type === 0x5a) {
        if (this.error === undefined) this.done(this.value);
        else this.fail(this.error);
      }
      off += 1 + length;
    }
    if (off < end) this.carry = Buffer.from(b.subarray(off, end));
  }

  query(value: bigint): Promise<bigint> {
    const promise = new Promise<bigint>(this.keep);
    this.socket.write(request(String(value)));
    return promise;
  }

  close(): void {
    this.socket.destroy();
  }
}
