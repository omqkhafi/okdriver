// Contract tests against a real PostgreSQL. They run when OKDRIVER_PG is set, as host:port/user/database
// with trust authentication; without it they are skipped, except in the CI job `contract` (wire.ts).
import { describe, expect, test } from "bun:test";
import { createPool, postgres } from "../../src/entry/postgres/index.ts";
import { AbortError, type PoolOptions } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { conformance, failure } from "./conformance.ts";
import { faulty, server, serverVariable, sleep } from "./wire.ts";

const at = server(serverVariable("OKDRIVER_PG"));

if (at === null) describe.skip("contract: postgres (set OKDRIVER_PG)", () => void test("real server", () => {}));
else {
  const config = (o: PoolOptions = {}) => ({ ...o, endpoint: at.endpoint, credentials: at.credentials });
  conformance({ name: "postgres", open: (o) => createPool(config(o)), param: (n) => `$${n}`, table: "okd_t" });

  describe("postgres cancel (FS-19)", () => {
    test("cancel.sole-statement-only and cancel.reports-real-outcome: an abort stops it on the server", async () => {
      const pool = createPool(config({ max: 1 }));
      const abort = new AbortController();
      const started = performance.now();
      const running = failure(pool.query("select pg_sleep(5)", [], { signal: abort.signal }));
      await sleep(100);
      abort.abort();
      const error = await running;
      expect(error).toBeInstanceOf(AbortError);
      expect([error.name, error.vendor?.code]).toEqual(["AbortError", "57014"]);
      expect(performance.now() - started).toBeLessThan(3000);
      expect((await pool.query("select 1 as a")).rows).toEqual([{ a: 1 }]);
      await pool.close();
    });

    test("transaction.cancel-state: a canceled statement leaves the transaction failed", async () => {
      const pool = createPool(config({ max: 1 }));
      const conn = await pool.connect();
      await conn.query("BEGIN");
      const running = failure(conn.query("select pg_sleep(5)"));
      await sleep(100);
      expect(await conn.cancel()).toBe("canceled");
      expect((await running).transactionState).toBe("failed-open");
      expect(conn.txStatus).toBe("failed");
      conn.release();
      await pool.close();
    });

    test("cancel.detach-typed-abort-error: with a statement behind the target, the server is not asked", async () => {
      const pool = createPool(config({ max: 1 }));
      const conn = await pool.connect();
      const first = failure(conn.query("select pg_sleep(0.3)"));
      const second = conn.query("select 2 as b from pg_sleep(0.1)");
      expect(await conn.cancel()).toBe("detached");
      const error = await first;
      expect([error.name, error.statementOutcome, error.vendor]).toEqual(["AbortError", "unknown", undefined]);
      expect((await second).rows).toEqual([{ b: 2 }]);
      conn.release();
      await pool.close();
    });

    test("cancel.fence: a late cancel request never reaches the next statement", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(postgres, fault.open, config({ max: 1 }));
      const conn = await pool.connect();
      for (let i = 0; i < 3; i++) {
        fault.next = { delayMs: 200 };
        const target = conn.query("select 1 as a from pg_sleep(0.05)");
        await sleep(10);
        const outcome = conn.cancel();
        // The target answers long before the delayed request arrives; nothing may follow it until then.
        const after = conn.query("select 2 as b from pg_sleep(0.4)");
        expect((await target).rows).toEqual([{ a: 1 }]);
        expect(await outcome).toBe("completed");
        expect((await after).rows).toEqual([{ b: 2 }]);
      }
      conn.release();
      await pool.close();
    });

    test("cancel.bounded-wait-discards-the-connection", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(postgres, fault.open, config({ max: 1, cancelTimeoutMs: 300 }));
      const conn = await pool.connect();
      const running = failure(conn.query("select pg_sleep(2)"));
      await sleep(50);
      fault.next = { swallow: true };
      const outcome = conn.cancel();
      const waiting = failure(conn.query("select 1"));
      expect((await running).statementOutcome).toBe("unknown");
      expect((await waiting).statementOutcome).toBe("not-sent");
      expect(await outcome).toBe("detached");
      expect(conn.state).toBe("broken");
      conn.release();
      expect((await pool.query("select 1 as a")).rows).toEqual([{ a: 1 }]);
      await pool.close();
    });

    test("cancel.capability-per-endpoint: a declared Supavisor is never sent a CancelRequest", async () => {
      const pool = createPool(config({ max: 1, endpointProfile: { pooler: "supavisor", mode: "session" } }));
      const conn = await pool.connect();
      expect(conn.capabilities.cancel).toBe("server-timeout-only");
      const running = failure(conn.query("select pg_sleep(0.3)"));
      expect(await conn.cancel()).toBe("detached");
      expect((await running).statementOutcome).toBe("unknown");
      conn.release();
      await pool.close();
    });

    test("waiters.every-waiter-settles and connection.single-socket: a killed backend", async () => {
      const pool = createPool(config({ max: 2 }));
      const conn = await pool.connect();
      const pid = ((await conn.query("select pg_backend_pid() as p")).rows[0] as { p: number }).p;
      const running = failure(conn.query("select pg_sleep(5)"));
      const queued = failure(conn.query("select 1"));
      await sleep(50);
      await pool.query("select pg_terminate_backend($1)", [pid]);
      expect((await running).statementOutcome).toBe("rejected-effects-possible");
      expect((await queued).class).toBe("connection");
      // The handle never comes back on a new backend (CP-02).
      expect((await failure(conn.query("select 1"))).class).toBe("connection");
      expect(conn.state).toBe("broken");
      conn.release();
      await pool.close();
    });

    test("liveness.connect-deadline and liveness.ping-after-idle", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(postgres, fault.open, config({ max: 1, pingAfterIdleMs: 20, pingTimeoutMs: 200 }));
      await pool.query("select 1");
      await sleep(40);
      // The idle connection goes silent: the ping finds it and a new connection serves the call.
      fault.silence();
      expect((await pool.query("select 1 as a")).rows).toEqual([{ a: 1 }]);
      await pool.close();
      const stuck = faulty(tcpTransport());
      stuck.next = { swallow: true };
      const never = createWirePool(postgres, stuck.open, config({ max: 1, connectTimeoutMs: 200 }));
      expect((await failure(never.query("select 1"))).condition).toBe("connect-failed");
      await never.close();
    });

    test("liveness.no-default-statement-timeout", async () => {
      const pool = createPool(config({ max: 1 }));
      expect((await pool.query("show statement_timeout", [], { rows: "array" })).rows).toEqual([["0"]]);
      await pool.close();
    });
  });
}
