// Scripted servers for the planted-secret test: real TCP peers that speak enough of each protocol to
// make the real driver take a given path, and that put the planted values into everything a hostile or
// verbose server controls. The driver, its core and its transport run unchanged.
import net from "node:net";

/** What the server quotes back in its error texts. */
export interface Planted {
  readonly password: string;
  readonly param: string;
  readonly cell: string;
}

export type Login = "ok" | "refuse" | "cleartext-password";

export interface Peer {
  readonly port: number;
  /** Cancel requests (PostgreSQL) and KILL statements (MySQL family) seen. */
  cancels: number;
  close(): Promise<void>;
}

async function listen(onSocket: (socket: net.Socket) => void): Promise<{ port: number; close(): Promise<void> }> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    onSocket(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const quote = (p: Planted): string => `password=${p.password} parameter=${p.param} cell=${p.cell}`;

// PostgreSQL.

const int32 = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n);
  return b;
};
const int16 = (n: number): Buffer => {
  const b = Buffer.alloc(2);
  b.writeInt16BE(n);
  return b;
};
const cstr = (s: string): Buffer => Buffer.from(`${s}\0`);
const pg = (type: string, ...body: Buffer[]): Buffer => {
  const payload = Buffer.concat(body);
  return Buffer.concat([Buffer.from(type), int32(payload.length + 4), payload]);
};
const pgReady = (tx: "I" | "T" | "E"): Buffer => pg("Z", Buffer.from(tx));
const pgDone = (tag: string): Buffer => pg("C", cstr(tag));
const pgError = (severity: string, code: string, p: Planted): Buffer =>
  pg(
    "E",
    ...[`S${severity}`, `V${severity}`, `C${code}`, `M${quote(p)}`, `D${quote(p)}`, `H${quote(p)}`, `W${quote(p)}`].map(cstr),
    Buffer.alloc(1),
  );
const pgRow = (oid: number, value: string): Buffer[] => [
  pg("T", int16(1), cstr("v"), int32(0), int16(0), int32(oid), int16(-1), int32(-1), int16(0)),
  pg("D", int16(1), int32(Buffer.byteLength(value)), Buffer.from(value)),
  pgDone("SELECT 1"),
];

/**
 * Statements by their SQL text: `fail` errors, `cell` returns the cell as text, `badint` returns it as an
 * int8, `hang` waits for a cancel, `silent` never answers, `drop` and `COMMIT` cut the connection, `junk`
 * breaks the protocol. `stall-row`, `stall-error` and `half-row` answer in part and then say nothing: a
 * whole row, an error, or half of a row, with the answer's end missing.
 */
export async function postgresPeer(planted: Planted, login: Login = "ok"): Promise<Peer> {
  /** Connections with a statement that waits for a cancel request, by process id. */
  const hanging = new Map<number, () => void>();
  let pid = 100;
  const self = { port: 0, cancels: 0, close: async () => {} };
  const server = await listen((socket) => {
    const mine = ++pid;
    let carry = Buffer.alloc(0);
    let started = false;
    let tx: "I" | "T" = "I";
    let sql = "";
    socket.on("data", (chunk: Buffer) => {
      carry = Buffer.concat([carry, chunk]);
      if (!started) {
        if (carry.length < 8 || carry.length < carry.readInt32BE(0)) return;
        if (carry.readInt32BE(4) === 80877102) {
          self.cancels++;
          const target = carry.readInt32BE(8);
          socket.end();
          hanging.get(target)?.();
          return;
        }
        carry = carry.subarray(carry.readInt32BE(0));
        started = true;
        if (login === "refuse") return void socket.end(pgError("FATAL", "28P01", planted));
        if (login === "cleartext-password") return void socket.write(pg("R", int32(3)));
        socket.write(Buffer.concat([pg("R", int32(0)), pg("S", cstr("server_version"), cstr("19.0")), pg("K", int32(mine), int32(7)), pgReady("I")]));
      }
      while (carry.length >= 5 && carry.length >= 1 + carry.readInt32BE(1)) {
        const type = String.fromCharCode(carry[0]!);
        const body = carry.subarray(5, 1 + carry.readInt32BE(1));
        carry = carry.subarray(1 + carry.readInt32BE(1));
        if (type === "P") sql = body.toString("utf8", 1, body.indexOf(0, 1));
        if (type !== "S") continue;
        const statement = sql;
        sql = "";
        const reply = (...messages: Buffer[]): void => void socket.write(Buffer.concat([...messages, pgReady(tx)]));
        if (statement === "BEGIN") {
          tx = "T";
          reply(pgDone("BEGIN"));
        } else if (statement === "COMMIT" || statement === "drop") socket.destroy();
        else if (statement === "ROLLBACK") {
          tx = "I";
          reply(pgDone("ROLLBACK"));
        } else if (statement.startsWith("SELECT pg_current_xact_id")) reply(...pgRow(25, "731"));
        else if (statement === "fail") reply(pgError("ERROR", "23505", planted));
        else if (statement === "cell") reply(...pgRow(25, planted.cell));
        else if (statement === "badint") reply(...pgRow(20, planted.cell));
        else if (statement === "hang") hanging.set(mine, () => (hanging.delete(mine), reply(pgError("ERROR", "57014", planted))));
        else if (statement === "stall-row") socket.write(Buffer.concat(pgRow(25, planted.cell).slice(0, 2)));
        else if (statement === "stall-error") socket.write(pgError("ERROR", "23505", planted));
        else if (statement === "half-row") socket.write(Buffer.concat(pgRow(25, planted.cell).slice(0, 2)).subarray(0, -1));
        else if (statement === "junk") socket.write(Buffer.concat([Buffer.from("D"), int32(1), Buffer.from(quote(planted))]));
        else if (statement !== "silent") reply(pgDone("OK"));
      }
    });
  });
  self.port = server.port;
  self.close = server.close;
  return self;
}

// The MySQL protocol.

const packet = (sequence: number, ...body: (Buffer | number[])[]): Buffer => {
  const payload = Buffer.concat(body.map((b) => (Array.isArray(b) ? Buffer.from(b) : b)));
  return Buffer.concat([Buffer.from([payload.length & 0xff, (payload.length >> 8) & 0xff, payload.length >> 16, sequence]), payload]);
};
const text = (s: string): Buffer => Buffer.concat([Buffer.from([Buffer.byteLength(s)]), Buffer.from(s)]);
const ok = (sequence: number, status = 2): Buffer => packet(sequence, [0, 0, 0, status, 0, 0, 0]);
const err = (sequence: number, errno: number, state: string, message: string): Buffer =>
  packet(sequence, [0xff, errno & 0xff, errno >> 8], Buffer.from(`#${state}${message}`));
const column = (sequence: number, name: string, type: number): Buffer =>
  packet(sequence, text("def"), text(""), text(""), text(""), text(name), text(name), [0x0c, 45, 0, 0, 1, 0, 0, type, 0, 0, 0, 0, 0]);
const resultSet = (columns: readonly (readonly [name: string, type: number])[], values: readonly string[]): Buffer =>
  Buffer.concat([
    packet(1, [columns.length]),
    ...columns.map(([name, type], i) => column(2 + i, name, type)),
    packet(2 + columns.length, ...values.map(text)),
    packet(3 + columns.length, [0xfe, 0, 0, 2, 0, 0, 0]),
  ]);

/** The same statement names as `postgresPeer`; the transaction is `START TRANSACTION` to `COMMIT`. */
export async function mysqlPeer(planted: Planted, login: Login = "ok"): Promise<Peer> {
  const hanging = new Map<number, () => void>();
  let thread = 100;
  const self = { port: 0, cancels: 0, close: async () => {} };
  const server = await listen((socket) => {
    const mine = ++thread;
    let carry = Buffer.alloc(0);
    let authenticated = false;
    let inTransaction = false;
    const id = Buffer.alloc(4);
    id.writeUInt32LE(mine);
    socket.write(packet(0, [10], Buffer.from("8.4.0\0"), id, Buffer.alloc(44)));
    socket.on("data", (chunk: Buffer) => {
      carry = Buffer.concat([carry, chunk]);
      while (carry.length >= 4 && carry.length >= 4 + carry.readUIntLE(0, 3)) {
        const body = carry.subarray(4, 4 + carry.readUIntLE(0, 3));
        carry = carry.subarray(4 + body.length);
        if (!authenticated) {
          authenticated = true;
          if (login === "refuse") return void socket.end(err(2, 1045, "28000", quote(planted)));
          socket.write(ok(2));
          continue;
        }
        if (body[0] === 0x0e) socket.write(ok(1, inTransaction ? 3 : 2));
        else if (body[0] !== 0x03) socket.write(ok(1));
        else {
          const sql = body.toString("utf8", 1);
          if (sql.startsWith("SELECT @@character_set_client")) {
            const names = ["a", "b", "c", "d", "e"].map((name) => [name, 253] as const);
            socket.write(resultSet(names, ["utf8mb4", "utf8mb4", "utf8mb4", "+00:00", String(mine)]));
          } else if (sql.startsWith("KILL QUERY ")) {
            self.cancels++;
            socket.write(ok(1));
            hanging.get(Number(sql.slice(11)))?.();
          } else if (sql === "START TRANSACTION") {
            inTransaction = true;
            socket.write(ok(1, 3));
          } else if (sql === "COMMIT" || sql === "drop") socket.destroy();
          else if (sql === "ROLLBACK") {
            inTransaction = false;
            socket.write(ok(1));
          } else if (sql.startsWith("fail")) socket.write(err(1, 1062, "23000", quote(planted)));
          else if (sql === "cell") socket.write(resultSet([["v", 253]], [planted.cell]));
          else if (sql === "stall-row") socket.write(resultSet([["v", 253]], [planted.cell]).subarray(0, -11));
          else if (sql === "half-row") socket.write(resultSet([["v", 253]], [planted.cell]).subarray(0, -12));
          else if (sql === "badint") socket.write(resultSet([["v", 8]], [planted.cell]));
          else if (sql === "hang") hanging.set(mine, () => (hanging.delete(mine), socket.write(err(1, 1317, "70100", quote(planted)))));
          else if (sql !== "silent") socket.write(ok(1, inTransaction ? 3 : 2));
        }
      }
    });
  });
  self.port = server.port;
  self.close = server.close;
  return self;
}
