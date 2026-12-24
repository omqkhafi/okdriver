// Turso Database in process: the real binding, a database file, and `bun:sqlite` reading it afterwards.
import { afterAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { connect } from "@tursodatabase/database";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { capabilities, createPool, type TursoConnect, type TursoDatabase } from "../../src/entry/turso/index.ts";
import { classify } from "../../src/engines/sqlite-service/turso-errors.ts";
import type { BatchError, Queryable } from "../../src/platform/contracts/index.ts";
import { failure } from "./conformance.ts";
import { KEPT, KEPT_ROWS, serviceSuite } from "./service.ts";

const dir = mkdtempSync(join(tmpdir(), "okdriver-turso-"));
const path = join(dir, "service.db");
const open: TursoConnect = () => connect(path) as unknown as Promise<TursoDatabase>;

serviceSuite({ name: "turso", open: (o) => createPool({ ...o, connect: open }), declared: capabilities, namesBatchIndex: true });

describe("contract: turso", () => {
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("service.committed-rows-are-in-the-database: another reader sees them", () => {
    const db = new Database(path);
    expect(db.query(`select a from ${KEPT} order by a`).values().map((r) => Number(r[0]))).toEqual([...KEPT_ROWS]);
    db.close();
  });

  // The shim reads English prose: this fails when the binding words a failure differently.
  test("service.error-class-from-message: the binding's messages are the ones the shim reads", async () => {
    const db = (await connect(join(dir, "shim.db"), { defaultQueryTimeout: 50 } as never)) as unknown as TursoDatabase;
    const thrown = async (work: () => unknown): Promise<unknown> => {
      try {
        await work();
      } catch (e) {
        return e;
      }
      throw new Error("expected a failure");
    };
    const all = async (sql: string) => (await db.prepare(sql)).all([]);
    await db.exec("create table t (a integer unique, b integer not null check (b > 0))");
    await db.exec("insert into t values (1, 1)");
    for (const sql of ["insert into t values (1, 1)", "insert into t values (2, null)", "insert into t values (3, 0)"]) {
      expect([sql, classify(await thrown(() => db.exec(sql))).class]).toEqual([sql, "constraint"]);
    }
    for (const sql of ["selec 1", "select * from nope", "select nope from t"]) expect([sql, classify(await thrown(() => db.prepare(sql))).class]).toEqual([sql, "syntax"]);
    const slow = "with recursive n(i) as (select 1 union all select i + 1 from n where i < 100000000) select count(*) from n";
    expect(classify(await thrown(() => all(slow))).class).toBe("timeout");
    await db.close();

    const holder = (await open()) as TursoDatabase;
    const waiter = (await open()) as TursoDatabase;
    await holder.exec("create table if not exists held (a)");
    await holder.exec("BEGIN IMMEDIATE");
    expect(classify(await thrown(() => waiter.exec("BEGIN IMMEDIATE"))).class).toBe("timeout");
    await holder.exec("ROLLBACK");
    await holder.close();
    await waiter.close();
  });
});

// `ATTACH` is experimental in the binding, so this block's connect function turns it on.
describe("contract: turso session state", () => {
  const own = mkdtempSync(join(tmpdir(), "okdriver-turso-state-"));
  const other = join(own, "other.db");
  let opened = 0;
  const counting: TursoConnect = () => {
    opened++;
    return connect(join(own, "state.db"), { experimental: ["attach"] } as never) as unknown as Promise<TursoDatabase>;
  };
  afterAll(() => rmSync(own, { recursive: true, force: true }));

  const attached = async (on: Queryable): Promise<boolean> => (await on.query("PRAGMA database_list", [], { rows: "array" })).rows.some((r) => (r as unknown[])[1] === "other");

  /** Refused on each pooled call, and the one connection of the pool is as it was. */
  async function refusedOnPool(statements: readonly string[]): Promise<void> {
    const pool = createPool({ connect: counting, max: 1 });
    for (const sql of statements) {
      for (const work of [pool.query(sql), pool.run(sql), pool.batch([{ sql: "select 1" }, { sql }])]) {
        const error = await failure(work);
        expect([sql, error.class, error.condition, error.statementOutcome]).toEqual([sql, "capability", "session-statement-on-pooled-query", "not-sent"]);
      }
      expect(((await failure(pool.batch([{ sql: "select 1" }, { sql }]))) as BatchError).batchIndex).toBe(1);
    }
    expect((await pool.query("PRAGMA foreign_keys")).rows).toEqual([{ foreign_keys: 0n }]);
    expect((await pool.query("select name from temp.sqlite_schema")).rows).toEqual([]);
    expect(await attached(pool)).toBe(false);
    await pool.close();
  }

  test("service.session-statement-refused-on-pooled: a PRAGMA write", () =>
    refusedOnPool(["PRAGMA foreign_keys = 1", "  pragma main.foreign_keys(1)", "-- x\nPRAGMA/* y */\"foreign_keys\"=1", "EXPLAIN PRAGMA foreign_keys=1", "explain /* x */ query plan PRAGMA foreign_keys(1)"]));
  test("service.session-statement-refused-on-pooled: ATTACH", () => refusedOnPool([`ATTACH '${other}' AS other`, `/* x */ ; attach database '${other}' as other`]));
  test("service.session-statement-refused-on-pooled: DETACH", () => refusedOnPool(["DETACH other", "detach database other"]));
  test("service.session-statement-refused-on-pooled: CREATE of a temporary object", () =>
    refusedOnPool(["CREATE TEMP TABLE t (a)", "create temporary view v as select 1", "CREATE TABLE temp.t (a)", 'CREATE TABLE IF NOT EXISTS "temp".t (a)', "CREATE TEMP TRIGGER g AFTER INSERT ON x BEGIN SELECT 1; END"]));

  test("service.session-state-connection-not-reused: a held connection that ran ATTACH is closed", async () => {
    const pool = createPool({ connect: counting, max: 1 });
    const start = opened;
    const plain = await pool.connect();
    await plain.query("PRAGMA table_info(sqlite_schema)");
    await plain.query("PRAGMA foreign_keys");
    plain.release();
    const conn = await pool.connect();
    expect(opened).toBe(start + 1);
    await conn.query(`ATTACH '${other}' AS other`);
    expect(await attached(conn)).toBe(true);
    conn.release();
    const next = await pool.connect();
    expect(opened).toBe(start + 2);
    expect(await attached(next)).toBe(false);
    next.release();
    await pool.close();
  });

  test("service.session-state-connection-not-reused: reset none and transaction() close it too", async () => {
    const pool = createPool({ connect: counting, max: 1 });
    const start = opened;
    const conn = await pool.connect();
    await conn.query("PRAGMA foreign_keys = 1");
    conn.release({ reset: "none" });
    expect((await pool.query("PRAGMA foreign_keys")).rows).toEqual([{ foreign_keys: 0n }]);
    expect(opened).toBe(start + 2);
    await pool.transaction(async (tx) => void (await tx.query("CREATE TEMP TABLE t (a)")));
    expect((await pool.query("select name from temp.sqlite_schema")).rows).toEqual([]);
    expect(opened).toBe(start + 3);
    await pool.close();
  });
});
