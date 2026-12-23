// The shared contract tests. Each test name starts with a behaviour id of
// spec/driver-contract/contract.json; vocabulary.test.ts checks that the ids exist.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AbortError, DriverError, type Connection, type Param, type Pool, type PoolOptions } from "../../src/platform/contracts/index.ts";

export interface Dialect {
  readonly name: string;
  open(options?: PoolOptions): Pool;
  /** Placeholder of the n-th parameter, or null where the skeleton takes none. */
  readonly param: ((n: number) => string) | null;
  /** A table name the suite may create and drop. */
  readonly table: string;
  /** How an integer literal arrives: MySQL types `1` as BIGINT, which is a bigint (ADR 046). */
  readonly literal?: "number" | "bigint";
  /** `checked-number`: the target refuses an integer beyond 2^53-1 (ADR 071). */
  readonly int64?: "checked-number";
  /**
   * `none`: the target has no interactive transaction. A target that has one only as `transaction()`
   * says `object`: a transaction statement written by hand is refused (ADR 071). Absent: both work.
   */
  readonly transactions?: "none" | "object";
}

export async function failure(p: Promise<unknown>): Promise<DriverError> {
  const error = await p.then(
    () => {
      throw new Error("expected a failure");
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DriverError);
  return error as DriverError;
}

export function conformance(d: Dialect): void {
  describe(`contract: ${d.name}`, () => {
    let pool: Pool;
    const t = d.table;
    const one = d.literal === "bigint" ? 1n : 1;
    const count = async (): Promise<number> => Number(((await pool.query(`select count(*) from ${t}`, [], { rows: "array" })).rows[0] as unknown[])[0]);
    beforeAll(async () => {
      pool = d.open({ max: 1 });
      await pool.query(`drop table if exists ${t}`);
      await pool.query(`create table ${t} (i int)`);
    });
    afterAll(async () => {
      await pool.query(`drop table if exists ${t}`);
      await pool.close();
    });

    test("result-modes.default-row-plain-object", async () => {
      const result = await pool.query("select 1 as a, 'x' as b, null as c");
      expect(result.rows).toEqual([{ a: one, b: "x", c: null }]);
      expect(result.fields.map((f) => f.name)).toEqual(["a", "b", "c"]);
      expect((await pool.query("select 1 as a, 'x' as b", [], { rows: "array" })).rows).toEqual([[one, "x"]]);
    });

    test("result-modes.raw-cells: text or bytes, with a type id and a format per column", async () => {
      const result = await pool.query("select 1 as a, 'x' as b, null as c", [], { rows: "raw" });
      expect(result.rows).toEqual([["1", "x", null]]);
      for (const field of result.fields) {
        expect(field.typeId).toBeDefined();
        expect(["text", "binary"]).toContain(field.format);
      }
    });

    if (d.param !== null) {
      const p = d.param;
      test("parameters.bound-not-interpolated", async () => {
        const value = "'; drop table x; --";
        const wide = d.int64 === "checked-number" ? 9007199254740991n : 9007199254740993n;
        const params: Param[] = [value, wide];
        const result = await pool.query(`select cast(${p(1)} as text) as s, cast(${p(2)} as bigint) as n`, params, { rows: "raw" });
        expect(result.rows).toEqual([[value, String(wide)]]);
      });
    }

    test("errors.typed-and-no-server-text", async () => {
      const error = await failure(pool.query("selec secret_value"));
      expect(error.class).toBe("syntax");
      expect(error.message).not.toContain("secret_value");
      expect(error.cause).toBeUndefined();
    });

    test("handle.release-generation: a second release and a late query fail and send nothing", async () => {
      const first = await pool.connect();
      first.release();
      expect(() => first.release()).toThrow("already released");
      expect((await failure(first.query("select 1"))).condition).toBe("handle-released");
      const second = await pool.connect();
      // The same connection, a new handle: the old one still cannot reach it.
      expect(() => first.discard()).toThrow("already released");
      expect((await second.query("select 1 as a")).rows).toEqual([{ a: one }]);
      second.release();
    });

    test.skipIf(d.transactions === "none")("transaction.commit-and-rollback", async () => {
      const before = await count();
      await pool.transaction(async (tx) => void (await tx.query(`insert into ${t} values (1)`)));
      expect(await count()).toBe(before + 1);
      await expect(
        pool.transaction(async (tx) => {
          await tx.query(`insert into ${t} values (2)`);
          throw new Error("no");
        }),
      ).rejects.toThrow("no");
      expect(await count()).toBe(before + 1);
    });

    test.skipIf(d.transactions === "none")("transaction.end-is-last: an unawaited write is rolled back, a later one is refused", async () => {
      const before = await count();
      let unawaited!: Promise<unknown>;
      let late!: () => Promise<unknown>;
      await expect(
        pool.transaction(async (tx) => {
          unawaited = tx.query(`insert into ${t} values (3)`);
          late = () => tx.query(`insert into ${t} values (4)`);
          throw new Error("abandon");
        }),
      ).rejects.toThrow("abandon");
      await unawaited;
      expect((await failure(late())).condition).toBe("handle-released");
      expect(await count()).toBe(before);
    });

    test.skipIf(d.transactions !== undefined)("transaction.status-from-server and release.reset-rolls-back", async () => {
      for (const reset of ["all", "none"] as const) {
        const before = await count();
        const conn = await pool.connect();
        expect(conn.txStatus).toBe("idle");
        await conn.query("BEGIN");
        await conn.query(`insert into ${t} values (5)`);
        expect(conn.txStatus).toBe("in-transaction");
        conn.release({ reset });
        const next = await pool.connect();
        expect(next.txStatus).toBe("idle");
        next.release();
        expect(await count()).toBe(before);
      }
    });

    test.skipIf(d.transactions !== undefined)("release.pool-never-returns-open-transaction", async () => {
      await pool.query("BEGIN");
      const conn = await pool.connect();
      expect(conn.txStatus).toBe("idle");
      conn.release();
    });

    test.skipIf(d.transactions === "none")("transaction.failed-never-commits", async () => {
      const before = await count();
      const outcome = await pool
        .transaction(async (tx) => {
          await tx.query(`insert into ${t} values (6)`);
          await tx.query("selec 1").catch(() => {});
          return "returned";
        })
        .catch((e: unknown) => e);
      // An engine that fails the whole transaction must not report a commit; one that does not may commit.
      if (outcome === "returned") expect(await count()).toBe(before + 1);
      else {
        expect((outcome as DriverError).transactionState).toBe("rolled-back");
        expect(await count()).toBe(before);
      }
    });

    test("waiters.every-waiter-settles: abort while queued, queue timeout, close", async () => {
      const own = d.open({ max: 1, queueTimeoutMs: 50 });
      const held = await own.connect();
      const abort = new AbortController();
      const aborted = failure(own.query("select 1", [], { signal: abort.signal }));
      abort.abort();
      const error = await aborted;
      expect(error).toBeInstanceOf(AbortError);
      expect([error.name, error.condition, error.statementOutcome]).toEqual(["AbortError", "abort-while-queued", "not-sent"]);
      expect((await failure(own.query("select 1"))).condition).toBe("admission-timeout");
      expect((await failure(own.connect())).condition).toBe("admission-timeout");
      held.release();
      await own.close();
      expect((await failure(own.query("select 1"))).statementOutcome).toBe("not-sent");

      const closing = d.open({ max: 1 });
      const busy = await closing.connect();
      const waiting = failure(closing.query("select 1"));
      const closed = closing.close(200);
      expect((await waiting).statementOutcome).toBe("not-sent");
      busy.release();
      await closed;
    });

    test("cancel.shared-signal-one-listener", async () => {
      const abort = new AbortController();
      // Attached at once, not attached in total: a synchronous engine finishes each call before the next.
      let listeners = 0;
      let most = 0;
      const add = abort.signal.addEventListener.bind(abort.signal);
      const remove = abort.signal.removeEventListener.bind(abort.signal);
      abort.signal.addEventListener = ((...args: Parameters<typeof add>) => ((most = Math.max(most, ++listeners)), add(...args))) as typeof add;
      abort.signal.removeEventListener = ((...args: Parameters<typeof remove>) => (listeners--, remove(...args))) as typeof remove;
      await Promise.all(Array.from({ length: 50 }, () => pool.query("select 1", [], { signal: abort.signal })));
      expect(most).toBe(1);
      expect(listeners).toBe(0);
    });

    test("pool.stats", async () => {
      const conn: Connection = await pool.connect();
      const waiting = pool.query("select 1");
      expect(pool.stats()).toEqual({ size: 1, idle: 0, busy: 1, connecting: 0, waiting: 1 });
      conn.release();
      await waiting;
      expect(pool.stats()).toEqual({ size: 1, idle: 1, busy: 0, connecting: 0, waiting: 0 });
    });

    test("capabilities.frozen-per-connection and server-info", async () => {
      const conn = await pool.connect();
      expect(Object.isFrozen(conn.capabilities)).toBe(true);
      expect(conn.serverInfo.version.length).toBeGreaterThan(0);
      expect(conn.serverInfo.poolerMode).toBeDefined();
      conn.release();
    });
  });
}
