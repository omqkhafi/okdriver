// What a server may send and what the driver keeps of it (ADR 068 decisions 10 and 11,
// docs/security/threat-model.md, T10 and T11). The peers are scripted TCP servers (peers.ts).
import { afterEach, describe, expect, test } from "bun:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createPool as mariadbPool } from "../../src/entry/mariadb/index.ts";
import { createPool as mysqlPool } from "../../src/entry/mysql/index.ts";
import { createPool as pgPool } from "../../src/entry/postgres/index.ts";
import { codecs } from "../../src/engines/postgres/codecs.ts";
import { PostgresCore } from "../../src/engines/postgres/core.ts";
import { seal } from "../../src/platform/credentials.ts";
import { DriverError, type LoginFacts, type Pool, type PoolOptions, type WireSink } from "../../src/platform/contracts/index.ts";
import { mysqlPeer, postgresPeer, type Hostile, type Peer } from "./peers.ts";

const planted = { password: `pw-${crypto.randomUUID()}`, param: `param-${crypto.randomUUID()}`, cell: `cell-${crypto.randomUUID()}` };
const PRE_LOGIN = 64 * 1024;

const open: (Peer | Pool)[] = [];
afterEach(async () => {
  for (const each of open.splice(0).reverse()) await each.close();
});

/** The error of a promise, which must settle: a driver that buffers what was announced waits forever. */
async function failure(promise: Promise<unknown>): Promise<DriverError> {
  const late = sleep(2000, "no answer in 2 s", { ref: false });
  try {
    throw new Error(`expected a failure, got ${String(await Promise.race([promise, late]))}`);
  } catch (error) {
    expect(error).toBeInstanceOf(DriverError);
    return error as DriverError;
  }
}

const tooLarge = (error: DriverError, size: number, outcome: string): void => {
  expect([error.condition, error.class, error.statementOutcome, error.retry]).toEqual(["message-too-large", "resource", outcome, "never"]);
  expect(error.message).toContain("maxMessageBytes");
  expect(error.message).toContain(`${size} bytes`);
};

const wire = [
  { name: "postgres", createPool: pgPool, peer: postgresPeer },
  { name: "mysql", createPool: mysqlPool, peer: mysqlPeer },
  { name: "mariadb", createPool: mariadbPool, peer: mysqlPeer },
];

for (const target of wire) {
  const isPostgres = target.name === "postgres";

  async function setup(o: PoolOptions & { maxMessageBytes?: number } = {}, hostile: Hostile = {}): Promise<Pool> {
    const peer = await target.peer(planted, "ok", hostile);
    open.push(peer);
    const pool = target.createPool({ endpoint: { host: "127.0.0.1", port: peer.port }, credentials: { user: "app", database: "app" }, max: 1, pingAfterIdleMs: false, suspectAfterMs: false, connectTimeoutMs: 1500, ...o });
    open.push(pool);
    return pool;
  }

  describe(`server message size: ${target.name}`, () => {
    test("after login, a header over the limit fails the statement and discards the connection", async () => {
      const pool = await setup({ maxMessageBytes: 100_000 });
      const conn = await pool.connect();
      const error = await failure(conn.query("header:100001"));
      tooLarge(error, 100_001, "unknown");
      expect(error.transactionState).toBe("unknown");
      expect(conn.state).toBe("broken");
      conn.release();
      // A new connection serves the next caller.
      expect((await pool.query("select 1")).rows).toEqual([]);
    });

    test("a message exactly at the limit is read, one byte more is refused", async () => {
      const pool = await setup({ maxMessageBytes: 100_000 });
      const { rows } = await pool.query("row:100000");
      expect((rows[0] as { v: string }).v.length).toBe(100_000 - (isPostgres ? 11 : 8));
      tooLarge(await failure(pool.query("row:100001")), 100_001, "unknown");
    });

    test("before login the limit is 64 KiB, whatever the option says", async () => {
      const pool = await setup({ maxMessageBytes: 1 << 30 }, { loginHeader: PRE_LOGIN + 1 });
      const error = await failure(pool.query("select 1"));
      tooLarge(error, PRE_LOGIN + 1, "not-sent");
      expect(error.message).toContain(`${PRE_LOGIN} byte`);
    });

    test("before login, a message of exactly 64 KiB is read, also under a smaller option", async () => {
      const pool = await setup({ maxMessageBytes: 1000 }, { loginMessage: PRE_LOGIN });
      expect((await pool.query("select 1")).rows).toEqual([]);
    });

    test("an option that is not a positive integer is refused when the pool is made", () => {
      for (const maxMessageBytes of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        let thrown: unknown;
        try {
          target.createPool({ endpoint: { host: "127.0.0.1", port: 1 }, credentials: { user: "app" }, maxMessageBytes });
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(RangeError);
      }
    });
  });

  describe(`server-chosen strings: ${target.name}`, () => {
    for (const state of ["2350", "23 05", "ab123", "2350\u0007"]) {
      test(`a SQLSTATE that does not have its form (${JSON.stringify(state)}) is dropped`, async () => {
        // The MySQL ERR packet has room for five bytes exactly.
        const sent = isPostgres ? state : state.padEnd(5, "_").slice(0, 5);
        const pool = await setup();
        const error = await failure(pool.query(`state:${sent}`));
        expect(error.class).toBe("internal");
        expect(error.vendor?.sqlState).toBeUndefined();
        expect(error.message).toBe(isPostgres ? "postgres internal" : `${target.name} 1062 internal`);
      });
    }

    test("a SQLSTATE in its form is passed on", async () => {
      const pool = await setup();
      expect((await failure(pool.query("state:23505"))).vendor?.sqlState).toBe("23505");
    });

    for (const [what, version] of [["overlong", "9".repeat(5000)], ["with a control character", "19.0\u001b[2J"]] as const) {
      test(`a server version ${what} is not kept`, async () => {
        const pool = await setup({}, { version });
        const conn = await pool.connect();
        expect(conn.serverInfo.version).toBe("");
        conn.release();
      });
    }
  });
}

test("a column name is the caller's data and reaches no error message", async () => {
  const peer = await postgresPeer(planted);
  open.push(peer);
  const pool = pgPool({ endpoint: { host: "127.0.0.1", port: peer.port }, credentials: { user: "app" }, suspectAfterMs: false });
  open.push(pool);
  const error = await failure(pool.query("named"));
  expect(error.class).toBe("data");
  expect(`${error.message}\n${error.stack ?? ""}`).not.toContain(planted.cell);
});

test("a string with no terminator inside its message is a protocol violation", async () => {
  const peer = await postgresPeer(planted);
  open.push(peer);
  const pool = pgPool({ endpoint: { host: "127.0.0.1", port: peer.port }, credentials: { user: "app" }, suspectAfterMs: false });
  open.push(pool);
  expect((await failure(pool.query("unterminated"))).condition).toBe("protocol-violation");
});

test("the parameter map cannot be poisoned, and what it keeps is bounded", () => {
  const message = (type: string, body: Buffer): Buffer => {
    const head = Buffer.alloc(5);
    head.write(type);
    head.writeInt32BE(body.length + 4, 1);
    return Buffer.concat([head, body]);
  };
  const parameter = (name: string, value: string): Buffer => message("S", Buffer.from(`${name}\0${value}\0`));
  const stream = Buffer.concat([
    message("R", Buffer.alloc(4)),
    parameter("__proto__", "x"),
    parameter("constructor", "y"),
    parameter("server_version", "19.0"),
    parameter("long_value", "v".repeat(5000)),
    parameter("n".repeat(5000), "v"),
    parameter("control", "a\nb"),
    ...Array.from({ length: 1000 }, (_, i) => parameter(`p${i}`, "v")),
    message("Z", Buffer.from("I")),
  ]);
  let facts: LoginFacts | undefined;
  const sink: WireSink = { reply: () => {}, loggedIn: (f) => void (facts = f), result: () => {}, failure: () => {} };
  const core = new PostgresCore(sink, { alloc: (n) => Buffer.allocUnsafe(n), byteLength: (s) => Buffer.byteLength(s) }, seal({ user: "app" }), codecs);
  core.receive(stream, 0, stream.length);
  const params = facts!.params;
  expect(Object.getPrototypeOf(params)).toBe(null);
  expect(Object.getOwnPropertyDescriptor(params, "__proto__")?.value).toBe("x");
  expect(params.server_version).toBe("19.0");
  const names = Object.keys(params);
  expect(names.length).toBe(64);
  expect([names.includes("long_value"), names.includes("control"), names.some((n) => n.length > 256)]).toEqual([false, false, false]);
});
