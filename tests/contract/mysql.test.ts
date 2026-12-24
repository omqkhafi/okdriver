// Contract tests against real MySQL and MariaDB. They run when OKDRIVER_MYSQL or OKDRIVER_MARIADB is set,
// as host:port/user/database with an empty password; without them they are skipped, except in the CI job
// `contract` (wire.ts).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createPool as mariadbPool } from "../../src/entry/mariadb/index.ts";
import { createPool as mysqlPool, mysql } from "../../src/entry/mysql/index.ts";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { MysqlFamilyCore } from "../../src/engines/mysql-family/index.ts";
import { AbortError, type Pool, type PoolOptions, type Queryable } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { conformance, failure } from "./conformance.ts";
import { faulty, server, serverVariable, sleep } from "./wire.ts";

/** An interrupted SLEEP over several rows is an error; over one row it returns 1 and no error. */
const LONG = "select sleep(1) from (select 1 union all select 2 union all select 3 union all select 4 union all select 5) q";

const engines = [
  // MySQL types a small literal BIGINT, MariaDB types it INT.
  { name: "mysql", engine: mysql, createPool: mysqlPool, literal: "bigint" as const, at: server(serverVariable("OKDRIVER_MYSQL")) },
  { name: "mariadb", engine: mariadb, createPool: mariadbPool, literal: "number" as const, at: server(serverVariable("OKDRIVER_MARIADB")) },
];

for (const { name, engine, createPool, literal, at } of engines) {
  if (at === null) {
    describe.skip(`contract: ${name} (set OKDRIVER_${name.toUpperCase()})`, () => void test("real server", () => {}));
    continue;
  }
  const config = (o: PoolOptions = {}) => ({ ...o, endpoint: at.endpoint, credentials: at.credentials });
  conformance({ name, open: (o) => createPool(config(o)), param: null, table: "okd_t", literal });
  const n = (value: number): number | bigint => (literal === "bigint" ? BigInt(value) : value);

  describe(`${name} login (ADR 063, ADR 065)`, () => {
    const identify = "select @@version_comment limit 1";
    const verify = "SHOW VARIABLES WHERE Variable_name IN ('character_set_client','character_set_connection','character_set_results','time_zone','pseudo_thread_id')";
    /** The read-back of a reset on a connection that is not proxied. */
    const direct = "SELECT @@character_set_client, @@character_set_connection, @@character_set_results, @@time_zone";
    const pins = ["SET NAMES utf8mb4", "SET time_zone='+00:00'"];
    const track = "SET SESSION session_track_transaction_info='STATE'";
    /** The COM_QUERY statements of the writes; a write holds one packet or a flight of them. */
    const statements = (sent: string[]): string[] => {
      const out: string[] = [];
      for (const chunk of sent) {
        for (let o = 0; o < chunk.length; ) {
          const length = chunk.charCodeAt(o) | (chunk.charCodeAt(o + 1) << 8) | (chunk.charCodeAt(o + 2) << 16);
          if (chunk.charCodeAt(o + 3) === 0 && chunk.charCodeAt(o + 4) === 0x03) out.push(chunk.slice(o + 5, o + 4 + length));
          o += 4 + length;
        }
      }
      return out;
    };

    test("connection.pins-verified: the pins are read back after the login and in the flight of a reset", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, config({ max: 1 }));
      const conn = await pool.connect();
      expect(statements(fault.sent)).toEqual([...pins, identify, verify, track]);
      // Behind the authentication, one write for each round trip: the two pins, who answers with the
      // read-back, and the tracker, which waits for that. As many as before the identification.
      expect(fault.sent.filter((w) => w.charCodeAt(3) === 0)).toHaveLength(4);
      fault.sent.length = 0;
      conn.release({ reset: "all" });
      // Before any await: the whole reset was written without waiting for an answer.
      expect(statements(fault.sent)).toEqual([...pins, track, direct]);
      expect((await pool.query("select @@time_zone as z")).rows).toEqual([{ z: "+00:00" }]);
      expect(fault.opened).toBe(1);
      await pool.close();
    });

    test("connection.pins-verified: a reset without a database reads the schema tracker back as it reads the pins", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, { endpoint: at.endpoint, credentials: { user: at.credentials.user }, max: 1 });
      const conn = await pool.connect();
      expect(statements(fault.sent)).toContain("SHOW VARIABLES WHERE Variable_name='session_track_schema'");
      fault.sent.length = 0;
      conn.release({ reset: "all" });
      expect(statements(fault.sent)).toEqual(["SET session_track_schema=1", "SELECT @@session_track_schema", ...pins, track, direct]);
      // The connection is still watched, so it is the next holder's.
      await pool.query("select 1");
      expect([fault.opened, fault.closed]).toEqual([1, 0]);
      await pool.close();
    });

    test("connection.pins-verified: a pin that reads back wrong in the reset of a direct connection breaks it", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, config({ max: 1 }));
      // In the place of the last variable, at the same length: only the reset's read-back names it so.
      fault.next = { rewrite: ["@@time_zone", "'+03:00'   "] };
      (await pool.connect()).release({ reset: "all" });
      await pool.query("select 1");
      expect([fault.opened, fault.closed]).toEqual([2, 1]);
      await pool.close();
    });

    test("connection.pins-verified: a pin that reads back wrong is a connect error, not retried", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, config({ max: 1 }));
      fault.next = { rewrite: ["time_zone='+00:00'", "time_zone='+03:00'"] };
      const error = await failure(pool.connect());
      expect([error.class, error.phase, error.statementOutcome, error.retry]).toEqual(["connection", "connect", "not-sent", "never"]);
      expect(error.message).toBe(`${name}: time_zone is not as the driver set it`);
      expect([fault.opened, fault.closed]).toEqual([1, 1]);
      await pool.close();
    });

    test("capabilities.proxy-by-connection-id: equal ids keep the server cancel", async () => {
      const pool = createPool(config({ max: 1 }));
      const conn = await pool.connect();
      expect([conn.serverInfo.pooler, conn.capabilities.cancel]).toEqual([null, "server-request"]);
      conn.release();
      await pool.close();
    });

    test("capabilities.proxy-by-connection-id: another id than the greeting's is a proxy", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, { ...config({ max: 1 }), endpointProfile: { mode: "session" } });
      // Another variable of the same length in its place: the id read is not the greeting's.
      fault.next = { rewrite: ["pseudo_thread_id", "protocol_version"] };
      const conn = await pool.connect();
      expect([conn.serverInfo.pooler, conn.serverInfo.poolerMode, conn.capabilities.cancel]).toEqual(["proxy", "session", "server-timeout-only"]);
      // No tracker on a connection that may share its backend.
      expect(statements(fault.sent)).toEqual([...pins, identify, verify.replace("pseudo_thread_id", "protocol_version")]);
      fault.sent.length = 0;
      conn.release();
      // A declared session mode is reset. What answers may still share the backend: it is not asked with `@@`.
      expect(statements(fault.sent)).toEqual([...pins, verify.replace("pseudo_thread_id", "protocol_version")]);
      await pool.close();
    });
  });

  describe(`${name} schema of a connection (ADR 064 decision 7)`, () => {
    const other = "okd_other";
    const bare = { user: at.credentials.user };
    const open = (o: PoolOptions = {}) => createPool({ ...o, endpoint: at.endpoint, credentials: bare });
    /** The schema and the server's id of the connection that answers. */
    const where = async (on: Queryable): Promise<{ db: unknown; id: unknown }> => (await on.query("select database() as db, connection_id() as id")).rows[0] as { db: unknown; id: unknown };
    const holder = async (pool: Pool): Promise<{ db: unknown; id: unknown }> => {
      const conn = await pool.connect();
      const seen = await where(conn);
      conn.release();
      return seen;
    };
    beforeAll(async () => {
      const pool = createPool(config({ max: 1 }));
      await pool.query(`create database if not exists ${other}`);
      await pool.query("drop table if exists okd_s");
      await pool.query("create table okd_s (i int) engine=innodb");
      await pool.close();
    });
    afterAll(async () => {
      const pool = createPool(config({ max: 1 }));
      await pool.query("drop table okd_s");
      await pool.query(`drop database ${other}`);
      await pool.close();
    });

    for (const reset of ["all", "none"] as const) {
      test(`release({ reset: "${reset}" }) after USE: the next holder is not on that schema`, async () => {
        const pool = open({ max: 1 });
        const conn = await pool.connect();
        const before = await where(conn);
        await conn.query(`use ${other}`);
        expect((await where(conn)).db).toBe(other);
        conn.release({ reset });
        const next = await holder(pool);
        expect(next.db).toBeNull();
        expect(next.id).not.toBe(before.id);
        await pool.close();
      });

      test(`release({ reset: "${reset}" }) behind a USE not yet answered, in an open transaction`, async () => {
        const pool = open({ max: 1 });
        const conn = await pool.connect();
        await conn.query("begin");
        await conn.query(`insert into ${at.credentials.database}.okd_s values (1)`);
        const used = conn.query(`use ${other}`);
        conn.release({ reset });
        await used;
        expect((await holder(pool)).db).toBeNull();
        expect((await pool.query(`select count(*) as n from ${at.credentials.database}.okd_s`)).rows).toEqual([{ n: 0n }]);
        await pool.close();
      });
    }

    test("USE inside transaction(): the commit resolves as committed and the schema does not stay", async () => {
      const pool = open({ max: 1 });
      const before = await holder(pool);
      const value = await pool.transaction(async (tx) => {
        await tx.query(`use ${other}`);
        await tx.query(`insert into ${at.credentials.database}.okd_s values (2)`);
        return "done";
      });
      expect(value).toBe("done");
      const next = await holder(pool);
      expect(next.db).toBeNull();
      expect(next.id).not.toBe(before.id);
      expect((await pool.query(`select i from ${at.credentials.database}.okd_s`)).rows).toEqual([{ i: 2 }]);
      await pool.query(`delete from ${at.credentials.database}.okd_s`);
      await pool.close();
    });

    test("USE inside transaction() that throws: rolled back, and the schema does not stay", async () => {
      const pool = open({ max: 1 });
      const boom = new Error("boom");
      const failed = pool.transaction(async (tx) => {
        await tx.query(`use ${other}`);
        await tx.query(`insert into ${at.credentials.database}.okd_s values (3)`);
        throw boom;
      });
      expect(await failed.catch((e: unknown) => e)).toBe(boom);
      expect((await holder(pool)).db).toBeNull();
      expect((await pool.query(`select count(*) as n from ${at.credentials.database}.okd_s`)).rows).toEqual([{ n: 0n }]);
      await pool.close();
    });

    test("a USE that the first words do not show, on a pooled statement: the connection is not pooled", async () => {
      const pool = open({ max: 1 });
      const before = await where(pool);
      await pool.query(`/*!use ${other} */`);
      const next = await where(pool);
      expect(next.db).toBeNull();
      expect(next.id).not.toBe(before.id);
      await pool.close();
    });

    test("no USE: the connection is reused after release and after transaction()", async () => {
      const pool = open({ max: 1 });
      const ids = [(await holder(pool)).id];
      const conn = await pool.connect();
      ids.push((await where(conn)).id);
      conn.release({ reset: "none" });
      ids.push((await pool.transaction((tx) => where(tx))).id, (await holder(pool)).id);
      expect(new Set(ids).size).toBe(1);
      await pool.close();
    });

    test("a pool with a database: USE then release, the same connection is back on its own database", async () => {
      const pool = createPool(config({ max: 1 }));
      const conn = await pool.connect();
      const before = await where(conn);
      await conn.query(`use ${other}`);
      conn.release({ reset: "all" });
      expect(await holder(pool)).toEqual(before);
      await pool.close();
    });

    // The server refuses an unknown variable; it accepts `=0`, and the read-back shows the value.
    for (const [how, rewrite] of [["refused", ["_schema=1", "_schemX=1"]], ["not applied", ["_schema=1", "_schema=0"]]] as const) {
      test(`tracking ${how}: a held connection is closed at release, a pooled statement keeps its connection`, async () => {
        const fault = faulty(tcpTransport());
        const pool = createWirePool(engine, fault.open, { endpoint: at.endpoint, credentials: bare, max: 1 });
        fault.next = { rewrite };
        const first = await where(pool);
        expect((await where(pool)).id).toBe(first.id);
        const conn = await pool.connect();
        expect((await where(conn)).id).toBe(first.id);
        fault.sent.length = 0;
        conn.release({ reset: "all" });
        // Closed, not reset: only the goodbye is written.
        expect([fault.sent.map((packet) => packet.charCodeAt(4)), fault.closed]).toEqual([[0x01], 1]);
        // The fault is for one transport: it is set again for the next.
        fault.next = { rewrite };
        const second = await where(pool);
        expect(second.id).not.toBe(first.id);
        // The commit is reported, and the connection that made it is closed.
        fault.sent.length = 0;
        expect(await pool.transaction(async () => "done")).toBe("done");
        expect((await where(pool)).id).not.toBe(second.id);
        await pool.close();
      });
    }
  });

  // The capability cannot be taken from a real server's greeting: the core is given packets by the
  // protocol's definition.
  test(`${name}: without CLIENT_SESSION_TRACK and a database, only a pooled statement keeps the connection`, () => {
    const written: string[] = [];
    const core = new MysqlFamilyCore(
      { reply: (bytes) => written.push(Buffer.from(bytes).toString("latin1", 5)), loggedIn: () => {}, result: () => {}, failure: () => {} },
      { alloc: (size: number) => Buffer.alloc(size), byteLength: (s: string) => Buffer.byteLength(s) } as never,
      { user: "u", password: () => undefined },
      { collation: 45 },
    );
    const feed = (...payload: number[]): void => {
      const packet = Buffer.from([payload.length, 0, 0, 1, ...payload]);
      core.receive(packet as never, 0, packet.length);
    };
    feed(10, ...Buffer.from("8.4.0"), 0, 7, 0, 0, 0, ...new Array<number>(16).fill(0));
    feed(0, 0, 0, 2, 0, 0, 0);
    expect(written.at(-1)).toBe("SET NAMES utf8mb4");
    expect([core.reusable(true), core.reusable(false)]).toEqual([false, true]);
  });

  describe(`${name} cancel (FS-24)`, () => {
    test("cancel.sole-statement-only and cancel.handle-greeting-id: an abort stops it on the server", async () => {
      const pool = createPool(config({ max: 1 }));
      const abort = new AbortController();
      const started = performance.now();
      const running = failure(pool.query(LONG, [], { signal: abort.signal }));
      await sleep(100);
      abort.abort();
      const error = await running;
      expect(error).toBeInstanceOf(AbortError);
      expect([error.name, error.vendor?.code]).toEqual(["AbortError", 1317]);
      expect(performance.now() - started).toBeLessThan(3000);
      expect((await pool.query("select 1 as a")).rows).toEqual([{ a: n(1) }]);
      await pool.close();
    });

    test("cancel.reports-real-outcome: what a one-row SLEEP did when interrupted is what is reported", async () => {
      const pool = createPool(config({ max: 1 }));
      const conn = await pool.connect();
      const running = conn.query("select sleep(5) as s").then(
        (result) => result.rows,
        (error: unknown) => error,
      );
      await sleep(100);
      const outcome = await conn.cancel();
      // MySQL ends the SLEEP early and answers a row; MariaDB answers error 1317.
      if (name === "mysql") expect([outcome, await running]).toEqual(["completed", [{ s: n(1) }]]);
      else {
        expect(outcome).toBe("canceled");
        expect(await running).toBeInstanceOf(AbortError);
      }
      conn.release();
      await pool.close();
    });

    test("transaction.cancel-state: the transaction stays open and the caller rolls back", async () => {
      const pool = createPool(config({ max: 1 }));
      await pool.query("drop table if exists okd_c");
      await pool.query("create table okd_c (i int)");
      const conn = await pool.connect();
      await conn.query("BEGIN");
      await conn.query("insert into okd_c values (1)");
      const running = failure(conn.query(LONG));
      await sleep(100);
      expect(await conn.cancel()).toBe("canceled");
      expect((await running).transactionState).toBe("open");
      expect(conn.txStatus).toBe("in-transaction");
      expect((await conn.query("select count(*) as n from okd_c")).rows).toEqual([{ n: 1n }]);
      await conn.query("ROLLBACK");
      expect((await conn.query("select count(*) as n from okd_c")).rows).toEqual([{ n: 0n }]);
      await conn.query("drop table okd_c");
      conn.release();
      await pool.close();
    });

    test("cancel.detach-typed-abort-error: with a statement behind the target, the server is not asked", async () => {
      const pool = createPool(config({ max: 1 }));
      const conn = await pool.connect();
      const first = failure(conn.query("select sleep(0.3)"));
      const second = conn.query("select 2 as b");
      expect(await conn.cancel()).toBe("detached");
      const error = await first;
      expect([error.name, error.statementOutcome, error.vendor]).toEqual(["AbortError", "unknown", undefined]);
      expect((await second).rows).toEqual([{ b: n(2) }]);
      conn.release();
      await pool.close();
    });

    test("cancel.fence: a late KILL QUERY never reaches the next statement", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, config({ max: 1 }));
      const conn = await pool.connect();
      for (let i = 0; i < 3; i++) {
        // Every write of the second connection is late: its login, then the KILL.
        fault.next = { delayMs: 60 };
        const target = conn.query("select sleep(0.05) as s");
        await sleep(10);
        const outcome = conn.cancel();
        const after = conn.query("select sleep(0.4) as s");
        expect((await target).rows).toEqual([{ s: n(0) }]);
        expect(await outcome).toBe("completed");
        // SLEEP returns 1 when something interrupts it.
        expect((await after).rows).toEqual([{ s: n(0) }]);
      }
      conn.release();
      await pool.close();
    });

    test("cancel.bounded-wait-discards-the-connection", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, config({ max: 1, cancelTimeoutMs: 300 }));
      const conn = await pool.connect();
      const running = failure(conn.query("select sleep(2)"));
      await sleep(50);
      fault.next = { swallow: true };
      const outcome = conn.cancel();
      const waiting = failure(conn.query("select 1"));
      expect((await running).statementOutcome).toBe("unknown");
      expect((await waiting).statementOutcome).toBe("not-sent");
      expect(await outcome).toBe("detached");
      expect(conn.state).toBe("broken");
      conn.release();
      expect((await pool.query("select 1 as a")).rows).toEqual([{ a: n(1) }]);
      await pool.close();
    });

    test("cancel.capability-per-endpoint: a declared ProxySQL is never sent a KILL QUERY", async () => {
      const pool = createPool(config({ max: 1, endpointProfile: { pooler: "proxysql" } }));
      const conn = await pool.connect();
      expect(conn.capabilities.cancel).toBe("server-timeout-only");
      const running = failure(conn.query("select sleep(0.3)"));
      expect(await conn.cancel()).toBe("detached");
      expect((await running).statementOutcome).toBe("unknown");
      conn.release();
      await pool.close();
    });
  });
}
