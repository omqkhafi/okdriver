// What a statement on the embedded SQLite handle may leave for the next caller: nothing from pool.query,
// and nothing from a holder once it is released. Runs on Bun, and on Node through the loader of
// tests/security: `node --experimental-transform-types --import ./tests/security/node-register.mjs <this file>`.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPool } from "../../src/entry/sqlite/index.ts";
import type { DriverError, Pool, Queryable } from "../../src/platform/contracts/index.ts";

const cells = async (on: Queryable, sql: string): Promise<unknown[][]> => (await on.query(sql, [], { rows: "array" })).rows as unknown[][];
const cell = async (on: Queryable, sql: string): Promise<string> => String((await cells(on, sql))[0]?.[0]);

/** Everything the statements of this file could have changed. */
async function state(pool: Pool): Promise<unknown> {
  const pragmas = ["foreign_keys", "synchronous", "busy_timeout", "query_only", "cache_size", "temp_store", "recursive_triggers", "locking_mode"];
  return {
    pragmas: await Promise.all(pragmas.map((name) => cell(pool, `PRAGMA ${name}`))),
    databases: (await cells(pool, "PRAGMA database_list")).map((row) => row[1]).filter((name) => name !== "temp"),
    temporary: await cells(pool, "select name from sqlite_temp_master"),
    like: await cell(pool, "select 'a' like 'A'"),
  };
}

const REFUSED = [
  "ATTACH ':memory:' AS okd",
  "  /* why */ -- so\n ; aTtAcH database ':memory:' as okd",
  "DETACH okd",
  "-- x\nDeTaCh database okd",
  "PRAGMA foreign_keys=0",
  "PRAGMA synchronous = 0",
  "-- x\n/* y */ pRaGmA/* z */main . Foreign_Keys(0)",
  'PRAGMA "foreign_keys"=0',
  "PRAGMA [main].`query_only`=1",
  "PRAGMA 'temp'.cache_size = 7",
  "PRAGMA case_sensitive_like = 1",
  "PRAGMA journal_mode = OFF",
  "PRAGMA some_pragma_of_tomorrow = 1",
  "EXPLAIN PRAGMA foreign_keys=0",
  "explain /* c */ query plan PRAGMA foreign_keys=0",
  "CREATE TEMP TABLE zz(i int)",
  "-- x\ncReAtE TeMpOrArY view v as select 1",
  "CREATE TABLE temp.zz (i int)",
  'CREATE TABLE IF NOT EXISTS "Temp".zz (i int)',
  "create virtual table [temp].f using fts5(a)",
];

const ALLOWED = [
  "PRAGMA foreign_keys",
  "PRAGMA main.cache_size",
  "PRAGMA database_list",
  "PRAGMA table_info(sqlite_master)",
  "pragma Index_List = sqlite_master",
  "PRAGMA integrity_check(1)",
  "PRAGMA user_version = 3",
  "PRAGMA main.application_id=7",
  "PRAGMA schema_version = 9",
  "PRAGMA incremental_vacuum(1)",
  "PRAGMA optimize(2)",
  "PRAGMA wal_checkpoint(TRUNCATE)",
  "explain select 1",
  "create table if not exists kept (i int)",
  "select 'pragma foreign_keys=0' as v",
];

describe("embedded sqlite session state", () => {
  test("session.refused-on-pooled-query: refused before anything runs", async () => {
    const pool = createPool();
    const before = await state(pool);
    for (const sql of REFUSED) {
      const got = await pool.query(sql).then(
        () => ({ condition: "ran" }) as Partial<DriverError>,
        (e: DriverError) => e,
      );
      expect([sql, got.condition, got.statementOutcome]).toEqual([sql, "session-statement-on-pooled-query", "not-sent"]);
      expect(got.message).toContain("use a held connection");
    }
    expect(await state(pool)).toEqual(before);
    await pool.close();
  });

  test("session.refused-on-pooled-query: a PRAGMA that reads, or changes only the file, runs", async () => {
    const pool = createPool();
    for (const sql of ALLOWED) await pool.query(sql);
    expect(await cell(pool, "PRAGMA user_version")).toBe("3");
    await pool.close();
  });

  /** Each is one a release must undo, with what shows it. */
  const LEFT: readonly (readonly string[])[] = [
    ["ATTACH ':memory:' AS okd"],
    ["CREATE TEMP TABLE zz(i int)"],
    ["PRAGMA foreign_keys=0"],
    ["PRAGMA synchronous=0"],
    ["PRAGMA busy_timeout=1"],
    ["PRAGMA cache_size=7", "PRAGMA main.cache_size=9"],
    ["PRAGMA temp_store=2", "CREATE TEMP TABLE zz(i int)"],
    ["PRAGMA recursive_triggers=1"],
    ["PRAGMA case_sensitive_like=1"],
    ["PRAGMA locking_mode=exclusive"],
    ["CREATE TEMP TABLE zz(i int)", "PRAGMA query_only=1"],
    ["EXPLAIN PRAGMA foreign_keys=0"],
  ];

  /** SQLite itself refuses these inside a transaction, with its code 1. */
  const NOT_IN_TRANSACTION = /^PRAGMA (?:synchronous|temp_store)/;

  for (const holder of ["a held connection", "transaction()", "a transaction() that rolls back"]) {
    test(`session.refused-on-pooled-query: ${holder} accepts them and the release cleans up`, async () => {
      const pool = createPool();
      const before = await state(pool);
      for (const statements of LEFT) {
        const work = async (on: Queryable): Promise<void> => {
          for (const sql of statements) {
            if (holder !== "a held connection" && NOT_IN_TRANSACTION.test(sql)) expect(await on.query(sql).then(() => "ran", (e: DriverError) => e.vendor?.code)).toBe(1);
            else await on.query(sql);
          }
        };
        if (holder === "a held connection") {
          const conn = await pool.connect();
          await work(conn);
          conn.release();
        } else if (holder === "transaction()") await pool.transaction(work);
        else
          await pool
            .transaction(async (tx) => {
              await work(tx);
              throw new Error("back out");
            })
            .catch((e: Error) => expect(e.message).toBe("back out"));
        expect([statements, await state(pool)]).toEqual([statements, before]);
        // The handle was kept: a discarded one would have lost the database in memory.
        expect(pool.stats().size).toBe(1);
      }
      await pool.close();
    });
  }

  test("session.refused-on-pooled-query: a release with reset none keeps the value, the next reset undoes it", async () => {
    const pool = createPool();
    for (const value of [7, 9]) {
      const conn = await pool.connect();
      await conn.query(`PRAGMA cache_size=${value}`);
      conn.release({ reset: "none" });
    }
    expect(await cell(pool, "PRAGMA cache_size")).toBe("9");
    (await pool.connect()).release();
    expect(await cell(pool, "PRAGMA cache_size")).toBe("-2000");
    await pool.close();
  });

  test("session.refused-on-pooled-query: a release restores a journal mode of one handle, not one of the file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "okdriver-journal-"));
    const mode = (on: Queryable): Promise<string> => cell(on, "PRAGMA journal_mode");
    const held = async (pool: Pool, ...modes: string[]): Promise<string> => {
      const conn = await pool.connect();
      for (const value of modes) await conn.query(`PRAGMA journal_mode=${value}`);
      conn.release();
      return mode(pool);
    };
    const pool = createPool({ path: join(dir, "journal.db") });
    await pool.query("create table t (a)");
    for (const value of ["memory", "off", "persist", "truncate"]) expect([value, await held(pool, value)]).toEqual([value, "delete"]);
    // `wal` is in the file from now on, also when a mode of one handle follows it.
    expect(await held(pool, "wal")).toBe("wal");
    for (const value of ["memory", "off", "persist", "truncate"]) expect([value, await held(pool, value)]).toEqual([value, "wal"]);
    expect(await held(pool, "delete")).toBe("delete");
    expect(await held(pool, "wal", "memory")).toBe("wal");
    await pool.close();

    const memory = createPool();
    expect(await held(memory, "off")).toBe("memory");
    await memory.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
