// Scripted servers for the planted-secret test: real TCP peers that speak enough of each protocol to
// make the real driver take a given path, and that put the planted values into everything a hostile or
// verbose server controls. The driver, its core and its transport run unchanged.
import { createHash } from "node:crypto";
import http from "node:http";
import net from "node:net";

/** What the server quotes back in its error texts. */
export interface Planted {
  readonly password: string;
  readonly param: string;
  readonly cell: string;
}

export type Login = "ok" | "refuse" | "cleartext-password";

/** What a test makes the server say at login. A size is that of one whole message, header included. */
export interface Hostile {
  /** A message header that announces this size, with no body behind it, in place of the login. */
  readonly loginHeader?: number;
  /** A whole message of this size during the login, which then goes on. */
  readonly loginMessage?: number;
  /** The server version stated. */
  readonly version?: string;
}

/** A header that announces a message of `size` bytes: nothing of the body is sent. */
const pgHeader = (type: string, size: number): Buffer => Buffer.concat([Buffer.from(type), int32(size - 1)]);
const myHeader = (sequence: number, size: number): Buffer => Buffer.from([(size - 4) & 0xff, ((size - 4) >> 8) & 0xff, (size - 4) >> 16, sequence]);

export interface Peer {
  readonly port: number;
  /** Cancel requests (PostgreSQL) and KILL statements (MySQL family) seen. */
  cancels: number;
  /** Connections that logged in. */
  logins: number;
  close(): Promise<void>;
}

/**
 * A row whose lengths are not those of its cells (ADR 081). Its message has the right size, one text column
 * was described, and the answer to the statement behind is in the same bytes.
 */
export const DAMAGED = {
  "claims 60 bytes, holds 2": 60,
  "claims more than the whole buffer": 1 << 20,
  "claims 1 byte, holds 2": 1,
  "no length of a value": "invalid",
  "two columns, one described": "two columns",
} as const;
export type Damaged = keyof typeof DAMAGED;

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
const pgDamaged = (what: Damaged): Buffer => {
  const claim = DAMAGED[what];
  const cell = Buffer.from("ab");
  if (claim === "two columns") return pg("D", int16(2), int32(2), cell, int32(2), cell);
  return claim === "invalid" ? pg("D", int16(1), int32(-2)) : pg("D", int16(1), int32(claim), cell);
};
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
export async function postgresPeer(planted: Planted, login: Login = "ok", hostile: Hostile = {}): Promise<Peer> {
  /** Connections with a statement that waits for a cancel request, by process id. */
  const hanging = new Map<number, () => void>();
  let pid = 100;
  const self = { port: 0, cancels: 0, logins: 0, close: async () => {} };
  const server = await listen((socket) => {
    const mine = ++pid;
    let carry = Buffer.alloc(0);
    let started = false;
    let tx: "I" | "T" = "I";
    let sql = "";
    let held = Buffer.alloc(0);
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
        if (hostile.loginHeader !== undefined) return void socket.write(pgHeader("N", hostile.loginHeader));
        // A NoticeResponse with one field: 5 bytes of header, the field's code and two zero bytes.
        self.logins++;
        const notice = hostile.loginMessage === undefined ? [] : [pg("N", Buffer.from("M"), Buffer.alloc(hostile.loginMessage - 8, "x"), Buffer.alloc(2))];
        socket.write(Buffer.concat([pg("R", int32(0)), ...notice, pg("S", cstr("server_version"), cstr(hostile.version ?? "19.0")), pg("K", int32(mine), int32(7)), pgReady("I")]));
      }
      while (carry.length >= 5 && carry.length >= 1 + carry.readInt32BE(1)) {
        const type = String.fromCharCode(carry[0]!);
        const body = carry.subarray(5, 1 + carry.readInt32BE(1));
        carry = carry.subarray(1 + carry.readInt32BE(1));
        if (type === "P") sql = body.toString("utf8", 1, body.indexOf(0, 1));
        if (type !== "S") continue;
        const statement = sql;
        sql = "";
        const reply = (...messages: Buffer[]): void => {
          socket.write(Buffer.concat([held, ...messages, pgReady(tx)]));
          held = Buffer.alloc(0);
        };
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
        // `header:N` announces a message of N bytes and sends no body; `row:N` is a row in a message of N bytes.
        else if (statement.startsWith("header:")) socket.write(pgHeader("D", Number(statement.slice(7))));
        else if (statement.startsWith("row:")) reply(...pgRow(25, "x".repeat(Number(statement.slice(4)) - 11)));
        // Sent with the answer to the next statement, which is already on its way.
        else if (statement.startsWith("damaged:")) {
          const [description, , done] = pgRow(25, "");
          held = Buffer.concat([description!, pgDamaged(statement.slice(8) as Damaged), done!, pgReady(tx)]);
        } else if (statement.startsWith("state:")) reply(pgError("ERROR", statement.slice(6), planted));
        else if (statement === "named") reply(pg("T", int16(1), cstr(planted.cell), int32(0), int16(0), int32(20), int16(-1), int32(-1), int16(0)), pg("D", int16(1), int32(1), Buffer.from("z")), pgDone("SELECT 1"));
        else if (statement === "unterminated") socket.write(pg("E", Buffer.from("Mabc")));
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
const text = (s: string): Buffer => {
  const n = Buffer.byteLength(s);
  return Buffer.concat([Buffer.from(n < 251 ? [n] : [0xfd, n & 0xff, (n >> 8) & 0xff, n >> 16]), Buffer.from(s)]);
};
const ok = (sequence: number, status = 2): Buffer => packet(sequence, [0, 0, 0, status, 0, 0, 0]);
const err = (sequence: number, errno: number, state: string, message: string): Buffer =>
  packet(sequence, [0xff, errno & 0xff, errno >> 8], Buffer.from(`#${state}${message}`));
const column = (sequence: number, name: string, type: number): Buffer =>
  packet(sequence, text("def"), text(""), text(""), text(""), text(name), text(name), [0x0c, 45, 0, 0, 1, 0, 0, type, 0, 0, 0, 0, 0]);
/** Every integer the protocol has, as large as `n` is. */
const lenenc = (n: number): number[] => {
  if (n < 251) return [n];
  const width = n <= 0xffffff ? 3 : 8;
  return [width === 3 ? 0xfd : 0xfe, ...Array.from({ length: width }, (_, i) => Math.floor(n / 256 ** i) % 256)];
};
const myDamaged = (what: Damaged): Buffer => {
  const claim = DAMAGED[what];
  const cell = Buffer.from("ab");
  // 0xff starts no length. At the start of a packet it is an error, so here it is the second value's.
  if (claim === "invalid") return Buffer.concat([packet(1, [2]), column(2, "v", 253), column(3, "w", 253), packet(4, text("ab"), [0xff], cell), packet(5, [0xfe, 0, 0, 2, 0, 0, 0])]);
  const row = claim === "two columns" ? [text("ab"), text("ab")] : [lenenc(claim), cell];
  return Buffer.concat([packet(1, [1]), column(2, "v", 253), packet(3, ...row), packet(4, [0xfe, 0, 0, 2, 0, 0, 0])]);
};
const resultSet = (columns: readonly (readonly [name: string, type: number])[], ...rows: readonly (readonly string[])[]): Buffer =>
  Buffer.concat([
    packet(1, [columns.length]),
    ...columns.map(([name, type], i) => column(2 + i, name, type)),
    ...rows.map((values, i) => packet(2 + columns.length + i, ...values.map(text))),
    packet(2 + columns.length + rows.length, [0xfe, 0, 0, 2, 0, 0, 0]),
  ]);

/** The same statement names as `postgresPeer`; the transaction is `START TRANSACTION` to `COMMIT`. */
export async function mysqlPeer(planted: Planted, login: Login = "ok", hostile: Hostile = {}): Promise<Peer> {
  const hanging = new Map<number, () => void>();
  let thread = 100;
  const self = { port: 0, cancels: 0, logins: 0, close: async () => {} };
  const server = await listen((socket) => {
    // As a real server does: the login sends two commands in one write, and each answer is its own write.
    socket.setNoDelay(true);
    const mine = ++thread;
    let carry = Buffer.alloc(0);
    let authenticated = false;
    let inTransaction = false;
    const id = Buffer.alloc(4);
    id.writeUInt32LE(mine);
    if (hostile.loginHeader !== undefined) socket.write(myHeader(0, hostile.loginHeader));
    else {
      // The bytes behind what is read of a greeting pad it to the size asked for.
      const version = Buffer.from(`${hostile.version ?? "8.4.0"}\0`);
      const pad = hostile.loginMessage === undefined ? 44 : hostile.loginMessage - 4 - 1 - version.length - 4;
      socket.write(packet(0, [10], version, id, Buffer.alloc(pad)));
    }
    socket.on("data", (chunk: Buffer) => {
      carry = Buffer.concat([carry, chunk]);
      while (carry.length >= 4 && carry.length >= 4 + carry.readUIntLE(0, 3)) {
        const body = carry.subarray(4, 4 + carry.readUIntLE(0, 3));
        carry = carry.subarray(4 + body.length);
        if (!authenticated) {
          authenticated = true;
          if (login === "refuse") return void socket.end(err(2, 1045, "28000", quote(planted)));
          self.logins++;
          socket.write(ok(2));
          continue;
        }
        if (body[0] === 0x0e) socket.write(ok(1, inTransaction ? 3 : 2));
        else if (body[0] !== 0x03) socket.write(ok(1));
        else {
          const sql = body.toString("utf8", 1);
          const pins = [["character_set_client", "utf8mb4"], ["character_set_connection", "utf8mb4"], ["character_set_results", "utf8mb4"], ["time_zone", "+00:00"]] as const;
          if (sql === "select @@version_comment limit 1") socket.write(resultSet([["@@version_comment", 253]], ["scripted"]));
          // The login's read-back, one row for each name, and the one of a reset (ADR 076).
          else if (sql.startsWith("SHOW VARIABLES WHERE Variable_name IN ")) socket.write(resultSet([["Variable_name", 253], ["Value", 253]], ...pins, ["pseudo_thread_id", String(mine)]));
          else if (sql.startsWith("SELECT @@character_set_client")) {
            socket.write(resultSet(pins.map(([name]) => [`@@${name}`, 253] as const), pins.map(([, value]) => value)));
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
          } else if (sql.startsWith("header:")) socket.write(myHeader(1, Number(sql.slice(7))));
          else if (sql.startsWith("row:")) socket.write(resultSet([["v", 253]], ["x".repeat(Number(sql.slice(4)) - 8)]));
          else if (sql.startsWith("damaged:")) socket.write(Buffer.concat([myDamaged(sql.slice(8) as Damaged), resultSet([["v", 253]], [planted.cell])]));
          // `columns:N` counts N columns and sends nothing more; `columns:N:K` sends K definitions, and then the
          // rest of an answer with one row, the cell.
          else if (sql.startsWith("columns:")) {
            const [, count, definitions] = sql.split(":");
            const rest = definitions === undefined ? [] : [...Array.from({ length: Number(definitions) }, (_, i) => column(2 + i, "v", 253)), packet(2 + Number(definitions), text(planted.cell)), packet(3 + Number(definitions), [0xfe, 0, 0, 2, 0, 0, 0])];
            socket.write(Buffer.concat([packet(1, lenenc(Number(count))), ...rest]));
          }
          else if (sql.startsWith("state:")) socket.write(err(1, 1062, sql.slice(6), quote(planted)));
          else if (sql.startsWith("fail")) socket.write(err(1, 1062, "23000", quote(planted)));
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

// libSQL server: Hrana 3 over HTTP and over WebSocket on one port. The statement's first word picks the path.

interface HranaRequest {
  type: string;
  stmt?: { sql: string };
  batch?: { steps: { stmt: { sql: string } }[] };
}

/** `silent` is never answered and `drop` closes the socket: both return null. */
function hrana(p: Planted, request: HranaRequest): { ok?: unknown; error?: unknown } | "drop" | "silent" {
  const failed = { message: quote(p), code: quote(p) };
  const result = (rows: unknown[][] = []) => ({ cols: [{ name: "v", decltype: null }], rows, affected_row_count: 0, last_insert_rowid: null });
  if (request.type === "close" || request.type === "open_stream" || request.type === "close_stream") return { ok: { type: request.type } };
  if (request.type === "get_autocommit") return { ok: { type: request.type, is_autocommit: false } };
  if (request.type === "batch") {
    const steps = request.batch!.steps;
    const errors = steps.map((s) => (s.stmt.sql.startsWith("fail") ? failed : null));
    return { ok: { type: "batch", result: { step_results: errors.map((e) => (e === null ? result() : null)), step_errors: errors } } };
  }
  const sql = request.stmt!.sql;
  if (sql.startsWith("drop") || sql.startsWith("silent")) return sql.startsWith("drop") ? "drop" : "silent";
  if (sql.startsWith("fail")) return { error: failed };
  const rows = sql.startsWith("SELECT sqlite_version") ? [[{ type: "text", value: "3.47.0" }]] : sql.startsWith("cell") ? [[{ type: "text", value: p.cell }]] : [];
  return { ok: { type: "execute", result: result(rows) } };
}

/** `refuse`: 401 over HTTP and `hello_error` over WebSocket, both quoting the secrets. */
export async function hranaPeer(p: Planted, login: "ok" | "refuse" = "ok"): Promise<Peer & { readonly tokens: string[] }> {
  const sockets = new Set<net.Socket>();
  const tokens: string[] = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      tokens.push(String(request.headers.authorization));
      if (login === "refuse") return void response.writeHead(401).end(quote(p));
      const results = [];
      for (const each of (JSON.parse(body) as { requests: HranaRequest[] }).requests) {
        const answer = hrana(p, each);
        if (answer === "drop") return void request.socket.destroy();
        if (answer === "silent") return;
        results.push(answer.error === undefined ? { type: "ok", response: answer.ok } : { type: "error", error: answer.error });
      }
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ baton: "b", results }));
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
  });
  server.on("upgrade", (request, socket) => {
    sockets.add(socket as net.Socket);
    socket.on("error", () => {});
    const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: hrana3\r\n\r\n`);
    const send = (value: unknown): void => {
      const text = Buffer.from(JSON.stringify(value));
      const head = text.length < 126 ? Buffer.from([0x81, text.length]) : Buffer.from([0x81, 126, text.length >> 8, text.length & 255]);
      socket.write(Buffer.concat([head, text]));
    };
    let held = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      held = Buffer.concat([held, chunk]);
      for (;;) {
        if (held.length < 6) return;
        const short = held[1]! & 127;
        const at = short === 126 ? 4 : 2;
        const length = short === 126 ? held.readUInt16BE(2) : short;
        if (held.length < at + 4 + length) return;
        const mask = held.subarray(at, at + 4);
        const data = Buffer.from(held.subarray(at + 4, at + 4 + length).map((b, i) => b ^ mask[i % 4]!));
        const opcode = held[0]! & 15;
        held = held.subarray(at + 4 + length);
        if (opcode === 8) return void socket.end();
        if (opcode !== 1) continue;
        const message = JSON.parse(data.toString()) as { type: string; jwt?: string; request_id: number; request: HranaRequest };
        if (message.type === "hello") {
          tokens.push(String(message.jwt));
          send(login === "refuse" ? { type: "hello_error", error: { message: quote(p), code: quote(p) } } : { type: "hello_ok" });
          continue;
        }
        const answer = hrana(p, message.request);
        if (answer === "drop") return void socket.destroy();
        if (answer === "silent") continue;
        const id = message.request_id;
        send(answer.error === undefined ? { type: "response_ok", request_id: id, response: answer.ok } : { type: "response_error", request_id: id, error: answer.error });
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    cancels: 0,
    logins: 0,
    tokens,
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
