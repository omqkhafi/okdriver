// What PostgreSQL's replies say beyond the status: the command tag that ended a transaction, and COPY, which
// is refused (ADR 067). A real server, set as for the other contract tests; CI reports them as skipped.
import { describe, expect, test } from "bun:test";
import { createPool } from "../../src/entry/postgres/index.ts";
import type { PoolOptions } from "../../src/platform/contracts/index.ts";
import { failure } from "./conformance.ts";
import { server } from "./wire.ts";

const at = server(process.env.OKDRIVER_PG);

if (at === null) describe.skip("postgres replies (set OKDRIVER_PG)", () => void test("real server", () => {}));
else {
  const config = (o: PoolOptions = {}) => ({ ...o, endpoint: at.endpoint, credentials: at.credentials });
  const table = "okd_r";

  describe("postgres replies", () => {
    test("transaction.ended-by-server: COMMIT, COMMIT AND CHAIN and ROLLBACK AND CHAIN reject with what the server did", async () => {
      const pool = createPool(config({ max: 1 }));
      await pool.query(`drop table if exists ${table}`);
      await pool.query(`create table ${table} (id int)`);
      const conn = await pool.connect();
      // [statements before, the end, what became of it, the rows that stay]
      const cases = [
        [[], "commit and chain", "committed", 1],
        [[], "commit", "committed", 1],
        [[], "rollback and chain", "rolled-back", 0],
        [[], "/* no first word */ commit and chain", "committed", 1],
        [["savepoint s"], "commit and chain", "committed", 1],
        [["savepoint s"], "rollback", "rolled-back", 0],
      ] as const;
      for (const [before, end, state, kept] of cases) {
        await conn.query(`delete from ${table}`);
        let late: unknown;
        const error = await failure(
          conn.transaction(async (tx) => {
            await tx.query(`insert into ${table} values (1)`);
            for (const sql of before) await tx.query(sql);
            await tx.query(end);
            late = await failure(tx.query(`insert into ${table} values (2)`));
          }),
        );
        expect([end, error.transactionState, error.statementOutcome]).toEqual([end, state, "applied"]);
        expect((late as { condition?: string }).condition).toBe("transaction-ended");
        // No chained transaction is left open, and nothing written behind the end stayed.
        expect([end, conn.txStatus]).toEqual([end, "idle"]);
        expect((await conn.query(`select count(*)::int as n from ${table}`)).rows).toEqual([{ n: kept }]);
      }
      // COMMIT in a failed transaction is answered ROLLBACK.
      const failed = await failure(
        conn.transaction(async (tx) => {
          await failure(tx.query("select 1/0"));
          await tx.query("commit and chain");
        }),
      );
      expect([failed.transactionState, conn.txStatus]).toEqual(["rolled-back", "idle"]);
      conn.release();
      await pool.close();
    });

    test("transaction.ended-by-server: ROLLBACK TO SAVEPOINT has the tag ROLLBACK and ends nothing", async () => {
      const pool = createPool(config({ max: 1 }));
      await pool.query(`drop table if exists ${table}`);
      await pool.query(`create table ${table} (id int)`);
      await pool.transaction(async (tx) => {
        await tx.query(`insert into ${table} values (1)`);
        await tx.query("savepoint s");
        await tx.query(`insert into ${table} values (2)`);
        await tx.query("rollback to savepoint s");
        await failure(tx.query("select 1/0"));
        await tx.query("rollback to s");
      });
      expect((await pool.query(`select id from ${table}`)).rows).toEqual([{ id: 1 }]);
      await pool.close();
    });

    test("query.copy-refused: COPY in either direction settles with a typed error and the connection stays usable", async () => {
      const pool = createPool(config({ max: 1 }));
      await pool.query(`drop table if exists ${table}`);
      await pool.query(`create table ${table} (id int)`);
      await pool.query(`insert into ${table} values (7)`);
      const conn = await pool.connect();
      const backend = (await conn.query("select pg_backend_pid() as pid")).rows;
      for (const [sql, condition, outcome] of [
        [`copy ${table} from stdin`, "copy-in-refused", "rejected-no-effects"],
        [`copy ${table} to stdout`, "copy-out-refused", "applied"],
      ] as const) {
        for (let i = 0; i < 2; i++) {
          const error = await failure(conn.query(sql));
          expect([error.class, error.condition, error.statementOutcome, error.vendor]).toEqual(["capability", condition, outcome, undefined]);
          expect((await conn.query(`select id from ${table}`)).rows).toEqual([{ id: 7 }]);
        }
      }
      expect((await conn.query("select pg_backend_pid() as pid")).rows).toEqual(backend);
      conn.release();
      // Inside a transaction a failed copy leaves it failed: it is rolled back, not committed.
      const inside = await failure(pool.transaction((tx) => tx.query(`copy ${table} from stdin`)));
      expect([inside.condition, inside.transactionState]).toEqual(["copy-in-refused", "failed-open"]);
      expect((await pool.query("select 1 as a")).rows).toEqual([{ a: 1 }]);
      await pool.close();
    });

    test("query.copy-refused: with statements behind, the server dropped one, so every waiter fails and no answer moves", async () => {
      const pool = createPool(config({ max: 1 }));
      await pool.query(`drop table if exists ${table}`);
      await pool.query(`create table ${table} (id int)`);
      const conn = await pool.connect();
      const settled = await Promise.all([`copy ${table} from stdin`, "select 2 as b", "select 3 as c"].map((sql) => failure(conn.query(sql))));
      expect(settled.map((e) => [e.condition, e.statementOutcome])).toEqual([
        ["copy-in-refused", "rejected-no-effects"],
        ["dead-peer-in-flight", "unknown"],
        ["dead-peer-in-flight", "unknown"],
      ]);
      expect(conn.state).toBe("broken");
      conn.release();
      expect((await pool.query("select 1 as a")).rows).toEqual([{ a: 1 }]);
      await pool.close();
    });
  });
}
