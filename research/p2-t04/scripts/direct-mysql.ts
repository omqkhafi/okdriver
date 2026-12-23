// The baseline for MySQL and MariaDB: a direct client for one text statement that returns one bigint,
// sharing nothing with src/. Built as direct-pg.ts is: it reads in place through onread, writes the
// statement straight into the request and returns the bare bigint. Empty password only.
import net from "node:net";

// LONG_PASSWORD, CONNECT_WITH_DB, PROTOCOL_41, TRANSACTIONS, SECURE_CONNECTION, PLUGIN_AUTH, DEPRECATE_EOF.
const FLAGS = 1 | 8 | 0x200 | 0x2000 | 0x8000 | 0x80000 | 0x1000000;

function packet(sequence: number, body: Buffer): Buffer {
  const out = Buffer.alloc(4 + body.length);
  out.writeUIntLE(body.length, 0, 3);
  out[3] = sequence;
  body.copy(out, 4);
  return out;
}

export class DirectMysql {
  private socket!: net.Socket;
  private readonly read = Buffer.allocUnsafe(65536);
  private carry: Buffer | null = null;
  /** 0 login, 1 column count, 2 column definition, 3 rows. */
  private step = 0;
  private user = "";
  private database = "";
  private value = 0n;
  private done!: (v: bigint) => void;
  private fail!: (e: Error) => void;
  private readonly keep = (resolve: (v: bigint) => void, reject: (e: Error) => void): void => {
    this.done = resolve;
    this.fail = reject;
  };

  static async connect(host: string, port: number, user: string, database: string): Promise<DirectMysql> {
    const c = new DirectMysql();
    c.user = user;
    c.database = database;
    const ready = new Promise<bigint>(c.keep);
    c.socket = net.connect({ host, port, onread: { buffer: c.read, callback: (n) => (c.receive(n), true) } });
    c.socket.setNoDelay(true);
    c.socket.on("error", (e) => c.fail(e));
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
    while (end - off >= 4) {
      const length = b[off]! | (b[off + 1]! << 8) | (b[off + 2]! << 16);
      if (end - off - 4 < length) break;
      this.take(b, off + 4, length, b[off + 3]!);
      off += 4 + length;
    }
    if (off < end) this.carry = Buffer.from(b.subarray(off, end));
  }

  private take(b: Buffer, s: number, length: number, sequence: number): void {
    const kind = b[s];
    if (kind === 0xff) return this.fail(new Error(`server error ${b.toString("utf8", s + 9, s + length)}`));
    if (this.step === 3) {
      // One column: a row starts with its length, the end of rows with 0xfe.
      if (kind === 0xfe) {
        this.step = 1;
        this.done(this.value);
      } else this.value = BigInt(b.toString("latin1", s + 1, s + 1 + kind!));
    } else if (this.step === 2) this.step = 3;
    else if (this.step === 1) this.step = 2;
    else if (sequence === 0) this.login(sequence);
    else if (kind === 0xfe) this.socket.write(packet(sequence + 1, Buffer.alloc(0)));
    else if (kind === 0x00) {
      this.step = 1;
      this.done(0n);
    }
  }

  private login(sequence: number): void {
    const head = Buffer.alloc(32);
    head.writeUInt32LE(FLAGS, 0);
    head.writeUInt32LE(0x1000000, 4);
    head[8] = 45; // utf8mb4_general_ci
    const tail = Buffer.from(`${this.user}\0\0${this.database}\0mysql_native_password\0`, "utf8");
    this.socket.write(packet(sequence + 1, Buffer.concat([head, tail])));
  }

  query(sql: string): Promise<bigint> {
    const promise = new Promise<bigint>(this.keep);
    const out = Buffer.allocUnsafe(5 + sql.length);
    out.writeUIntLE(1 + sql.length, 0, 3);
    out[3] = 0;
    out[4] = 0x03;
    out.write(sql, 5, "latin1");
    this.socket.write(out);
    return promise;
  }

  close(): void {
    this.socket.destroy();
  }
}
