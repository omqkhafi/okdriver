// Contract tests against real MySQL and MariaDB. They run when OKDRIVER_MYSQL or OKDRIVER_MARIADB is set,
// as host:port/user/database with an empty password; without them they are skipped, except in the CI job
// `contract` (wire.ts).
import { describe, expect, test } from "bun:test";
import { createPool as mariadbPool } from "../../src/entry/mariadb/index.ts";
import { createPool as mysqlPool, mysql } from "../../src/entry/mysql/index.ts";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { AbortError, type PoolOptions } from "../../src/platform/contracts/index.ts";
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
    const verify = "SELECT @@character_set_client, @@character_set_connection, @@character_set_results, @@time_zone, CONNECTION_ID()";
    const pinned = (sent: string[]) => sent.map((packet) => packet.slice(5)).filter((sql) => sql.startsWith("SET ") || sql === verify);
    const flight = ["SET NAMES utf8mb4", "SET time_zone='+00:00'", "SET SESSION session_track_transaction_info='STATE'", verify];

    test("connection.pins-verified: the pins are read back after the login and in the flight of a reset", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, config({ max: 1 }));
      const conn = await pool.connect();
      expect(pinned(fault.sent)).toEqual(flight);
      fault.sent.length = 0;
      conn.release({ reset: "all" });
      // Before any await: the whole reset was written without waiting for an answer.
      expect(pinned(fault.sent)).toEqual(flight);
      expect((await pool.query("select @@time_zone as z")).rows).toEqual([{ z: "+00:00" }]);
      expect(fault.opened).toBe(1);
      await pool.close();
    });

    test("connection.pins-verified: a pin that reads back wrong is a connect error, not retried", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, config({ max: 1 }));
      fault.next = { rewrite: ["@@time_zone", "'+03:00'   "] };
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
      const pool = createWirePool(engine, fault.open, config({ max: 1 }));
      fault.next = { rewrite: ["CONNECTION_ID()", "0              "] };
      const conn = await pool.connect();
      expect([conn.serverInfo.pooler, conn.serverInfo.poolerMode, conn.capabilities.cancel]).toEqual(["proxy", "unknown", "server-timeout-only"]);
      conn.release();
      await pool.close();
    });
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
