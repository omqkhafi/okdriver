// The service suite (ADR 071), run next to the shared conformance suite against every target of the
// service class. Each test name starts with a behaviour id of spec/driver-contract/contract.json.
// It runs under `bun:test` and, inside workerd, under workerd/bun-test.ts.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AbortError, BatchError, type CapabilitySet, type DriverError, type Param, type PoolOptions, type ServicePool } from "../../src/platform/contracts/index.ts";
import { conformance, failure, type Dialect } from "./conformance.ts";

export interface ServiceTarget {
  readonly name: string;
  open(options?: PoolOptions): ServicePool;
  /** The entry's generated set. */
  readonly declared: CapabilitySet;
  /** False where the service does not name the failing statement of a batch. */
  readonly namesBatchIndex: boolean;
}

/** What the suite leaves in this table is read again by a client that is not the driver. */
export const KEPT = "okd_kept";
export const KEPT_ROWS = [1, 2, 3] as const;

export function serviceSuite(s: ServiceTarget): void {
  const exact = s.declared.int64 === "bigint";
  const interactive = s.declared.interactiveTransactions;
  const dialect: Dialect = {
    name: s.name,
    open: (o) => s.open(o),
    param: () => "?",
    table: "okd_t",
    ...(exact ? { literal: "bigint" as const } : { int64: "checked-number" as const }),
    transactions: interactive ? "object" : "none",
  };
  conformance(dialect);

  describe(`service: ${s.name}`, () => {
    let pool: ServicePool;
    const count = async (where = ""): Promise<number> => Number(((await pool.query(`select count(*) from okd_s ${where}`, [], { rows: "array" })).rows[0] as unknown[])[0]);
    beforeAll(async () => {
      pool = s.open({ max: 1 });
      await pool.run("drop table if exists okd_s");
      await pool.run(`drop table if exists ${KEPT}`);
      await pool.run("create table okd_s (a integer primary key, b text unique, c blob)");
      await pool.run(`create table ${KEPT} (a integer)`);
    });
    afterAll(async () => {
      await pool.run("drop table if exists okd_s");
      await pool.close();
    });

    test("capabilities.declared-per-entry: the connection has exactly what the entry declares", async () => {
      const conn = await pool.connect();
      expect(conn.capabilities).toEqual(s.declared);
      conn.release();
    });

    test("service.query-gives-rows-run-gives-effects", async () => {
      const run = await pool.run("insert into okd_s (b, c) values (?, ?), (?, ?)", ["one", new Uint8Array([0, 255]), "two", null]);
      expect(run.affectedRows).toBe(2);
      expect(Number(run.lastInsertId)).toBe(2);
      expect((await pool.run("update okd_s set c = c where a > ?", [99])).affectedRows).toBe(0);
      const result = await pool.query("select b as x, c as x from okd_s where a = 1", [], { rows: "array" });
      expect(result.affectedRows).toBe(null);
      expect(result.fields.map((f) => f.name)).toEqual(["x", "x"]);
      expect(result.rows).toEqual([["one", new Uint8Array([0, 255])]]);
    });

    test("service.batch-is-atomic-and-returns-effects-only", async () => {
      const before = await count();
      const done = await pool.batch([{ sql: "insert into okd_s (b) values (?)", params: ["three"] }, { sql: "update okd_s set c = null" }]);
      expect(done.map((e) => e.affectedRows)).toEqual([1, before + 1]);
      expect(Object.keys(done[0]!)).toEqual(["affectedRows", "lastInsertId"]);
      const error = await failure(pool.batch([{ sql: "insert into okd_s (b) values ('four')" }, { sql: "insert into okd_s (b) values ('one')" }]));
      expect(error).toBeInstanceOf(BatchError);
      expect(error.class).toBe("constraint");
      expect((error as BatchError).batchIndex).toBe(s.namesBatchIndex ? 1 : undefined);
      expect(await count()).toBe(before + 1);
    });

    test("service.unsafe-integer-parameter-refused-before-send", async () => {
      const before = await count();
      const insert = "insert into okd_s (a) values (?)";
      if (!exact) {
        for (const wide of [9007199254740993n, -9007199254740993n, 2 ** 53, 1e300] as Param[]) {
          const error = await failure(pool.run(insert, [wide]));
          expect([error.class, error.phase, error.statementOutcome]).toEqual(["data", "bind", "not-sent"]);
          expect(error.message).not.toContain("9007199254740");
        }
        const batch = await failure(pool.batch([{ sql: "insert into okd_s (a) values (100)" }, { sql: insert, params: [2n ** 60n] }]));
        expect([(batch as BatchError).batchIndex, batch.statementOutcome]).toEqual([1, "not-sent"]);
        expect(await count()).toBe(before);
      } else {
        // Exact, or withheld where the binding reports the rowid as a rounded number: never rounded.
        const id = (await pool.run(insert, [9007199254740993n])).lastInsertId;
        expect(id === null ? null : BigInt(id)).toBe(id === null ? null : 9007199254740993n);
        expect((await pool.query("select a from okd_s where a = ?", [9007199254740993n])).rows).toEqual([{ a: 9007199254740993n }]);
        await pool.run("delete from okd_s where a = ?", [9007199254740993n]);
      }
      const beyond = await failure(pool.run(insert, [2n ** 64n]));
      expect([beyond.class, beyond.statementOutcome]).toEqual(["data", "not-sent"]);
    });

    test("service.integer-never-rounded", async () => {
      const read = pool.query("select 9007199254740993 as n");
      if (exact) return void expect((await read).rows).toEqual([{ n: 9007199254740993n }]);
      const error = await failure(read);
      expect(error.class).toBe("data");
      expect(error.message).not.toContain("9007199254740");
    });

    test("service.parameter-types-refused-before-send", async () => {
      const before = await count();
      for (const bad of [{ a: 1 }, [1], undefined, () => 1, new Date(0), Number.NaN, Infinity] as unknown[]) {
        const error = await failure(pool.run("insert into okd_s (b) values (?)", [bad as Param]));
        expect([error.class, error.phase, error.statementOutcome]).toEqual(["data", "bind", "not-sent"]);
        expect(error.message).not.toContain("[object");
      }
      expect(await count()).toBe(before);
    });

    test("service.abort-in-flight-is-unknown: no service confirms a cancel", async () => {
      const abort = new AbortController();
      const running = failure(pool.query("select 1", [], { signal: abort.signal }));
      abort.abort();
      const error = await running;
      expect(error).toBeInstanceOf(AbortError);
      expect([error.condition, error.statementOutcome]).toEqual(["abort-after-send", "unknown"]);
      const conn = await pool.connect();
      const held = failure(conn.query("select 1"));
      expect(await conn.cancel()).toBe("detached");
      expect((await held).statementOutcome).toBe("unknown");
      expect((await conn.query("select 2 as b")).rows.length).toBe(1);
      conn.release();
      const early = await failure(pool.run("delete from okd_s", [], { signal: AbortSignal.abort() }));
      expect(early.statementOutcome).toBe("not-sent");
    });

    test("service.transaction-statements-by-hand-refused", async () => {
      const words = ["BEGIN", "  commit", "-- x\nROLLBACK", "/* y */ ; SavePoint s", "release s", "END"];
      const refuses = async (work: Promise<unknown>): Promise<void> => {
        const refused = await failure(work);
        expect([refused.class, refused.statementOutcome]).toEqual(["capability", "not-sent"]);
      };
      for (const sql of words) {
        await refuses(pool.query(sql));
        await refuses(pool.run(sql));
        await refuses(pool.batch([{ sql }]));
      }
      const conn = await pool.connect();
      for (const sql of words) await refuses(conn.query(sql));
      conn.release();
    });

    test.skipIf(interactive)("service.no-interactive-transaction", async () => {
      const error = await failure(pool.transaction(async () => {}));
      expect(error.condition).toBe("unsupported-capability");
      expect(await count("where a < 0")).toBe(0);
    });

    test.skipIf(!interactive)("service.transaction-ended-by-the-service-is-seen", async () => {
      const before = await count();
      let after!: DriverError;
      const failed = await failure(
        pool.transaction(async (tx) => {
          await tx.query("insert into okd_s (b) values ('five')");
          await tx.query("insert or rollback into okd_s (b) values ('one')").catch(() => {});
          after = await failure(tx.query("insert into okd_s (b) values ('six')"));
        }),
      );
      expect(after.condition).toBe("transaction-ended");
      expect(failed.transactionState).toBe("rolled-back");
      expect(await count()).toBe(before);
      // A failure that leaves it open: the transaction goes on and commits.
      await pool.transaction(async (tx) => {
        await tx.query("insert into okd_s (b) values ('one')").catch(() => {});
        await tx.query("insert into okd_s (b) values ('seven')");
      });
      expect(await count("where b = 'seven'")).toBe(1);
    });

    test("service.committed-rows-are-in-the-database", async () => {
      await pool.batch([{ sql: `insert into ${KEPT} values (1)` }, { sql: `insert into ${KEPT} values (2)` }]);
      await pool.batch([{ sql: `insert into ${KEPT} values (8)` }, { sql: "selec" }]).catch(() => {});
      if (interactive) {
        await pool.transaction(async (tx) => void (await tx.query(`insert into ${KEPT} values (3)`)));
        await pool
          .transaction(async (tx) => {
            await tx.query(`insert into ${KEPT} values (9)`);
            throw new Error("no");
          })
          .catch(() => {});
      } else await pool.run(`insert into ${KEPT} values (3)`);
    });
  });
}

/** For D1 and Durable Objects, where the state belongs to the service and no close removes it. */
export function sharedStateSuite(s: ServiceTarget): void {
  describe(`service: ${s.name} shared state`, () => {
    const WRITE = "PRAGMA case_sensitive_like = 1";
    const unchanged = async (pool: ServicePool): Promise<void> => {
      expect((await pool.query("select 'a' like 'A' as v", [], { rows: "array" })).rows.map((r) => Number((r as unknown[])[0]))).toEqual([1]);
    };

    test("service.session-statement-refused-on-pooled: and in any statement of a string", async () => {
      const pool = s.open({ max: 1 });
      for (const sql of [WRITE, `select 1; ${WRITE}`, `EXPLAIN ${WRITE}`, `select 1; explain query plan ${WRITE}`, "ATTACH ':memory:' AS other", "DETACH other", "CREATE TEMP TABLE t (a)"]) {
        for (const work of [pool.query(sql), pool.run(sql), pool.batch([{ sql }])]) {
          const error = await failure(work);
          expect([sql, error.condition, error.statementOutcome]).toEqual([sql, "session-statement-on-pooled-query", "not-sent"]);
        }
      }
      await unchanged(pool);
      await pool.close();
    });

    test("service.shared-session-state-refused: on a held connection too", async () => {
      const pool = s.open({ max: 1 });
      const conn = await pool.connect();
      for (const sql of [WRITE, `select 1; ${WRITE}`, `EXPLAIN ${WRITE}`]) {
        const error = await failure(conn.query(sql));
        expect([sql, error.condition, error.statementOutcome]).toEqual([sql, "unsupported-capability", "not-sent"]);
      }
      await conn.query("PRAGMA table_info(sqlite_schema)").catch(() => {});
      conn.release();
      // It ends with its transaction, so it is let through.
      await pool.batch([{ sql: "PRAGMA defer_foreign_keys = 1" }]);
      await unchanged(pool);
      await pool.close();
    });
  });
}
