// session.refused-on-pooled-query on real servers: nothing that the driver recognises as leaving state
// reaches a connection through pool.query, what ends with its transaction runs everywhere, and a held
// connection accepts the rest. The first part needs no server. Variables as in postgres.test.ts and
// mysql.test.ts.
import { describe, expect, test } from "bun:test";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { mysql } from "../../src/engines/mysql/index.ts";
import { postgres } from "../../src/engines/postgres/index.ts";
import type { Queryable, WireEngine } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { server, serverVariable } from "./wire.ts";

interface Case {
  readonly engine: WireEngine;
  readonly variable: string;
  /** Refused on pool.query. */
  readonly refused: readonly string[];
  /** Run on pool.query: nothing of theirs outlives them, or the words only look alike. */
  readonly allowed: readonly string[];
}

const FAMILY_REFUSED = [
  "CREATE TEMPORARY TABLE okd_t(i int)",
  "-- x\n/* y */ create  temporary table if not exists okd_t(i int)",
  "CREATE TEMPORARY TABLE okd_t LIKE okd_real",
  "CREATE /*!32302 TEMPORARY */ TABLE okd_t(i int)",
  "/*!50100 CREATE TEMPORARY TABLE okd_t(i int) */",
  "PREPARE okd FROM 'select 1'",
  "LOCK TABLES okd_real READ",
  "LOCK TABLE okd_real WRITE",
  "LOCK INSTANCE FOR BACKUP",
  "FLUSH TABLES WITH READ LOCK",
  "FLUSH LOCAL TABLES okd_real WITH READ LOCK",
  "FLUSH NO_WRITE_TO_BINLOG TABLE okd_real FOR EXPORT",
  "BACKUP STAGE START",
  "BACKUP LOCK okd_real",
  "HANDLER okd_real OPEN AS okd",
  "handler `okd`.`okd_real` open",
  "SELECT 1 INTO @okd",
  "/*!40101 SET @okd = 1 */",
  "use okd",
  "(select 1 into @okd)",
  "WITH x AS (SELECT 1 a) SELECT a FROM x INTO @okd",
  "GET DIAGNOSTICS @okd = NUMBER",
];

const FAMILY_ALLOWED = [
  "FLUSH TABLES",
  "select 'into @okd' as words",
  "select 1 as a -- into @okd",
  "insert into okd_real select 1 from okd_real where 'into @' = 'x'",
  "create table if not exists okd_real(i int) comment 'temporary'",
];

const CASES: Readonly<Record<string, Case>> = {
  postgres: {
    engine: postgres,
    variable: "OKDRIVER_PG",
    refused: [
      "CREATE TEMP TABLE okd_t(i int)",
      "CREATE TEMPORARY TABLE okd_t(i int)",
      "create global temp table okd_t(i int)",
      "CREATE LOCAL TEMPORARY TABLE okd_t(i int)",
      "; ;CREATE TEMP TABLE okd_t(i int)",
      "CREATE TEMP TABLE okd_t AS SELECT 1 a",
      "CREATE TEMP TABLE okd_t(i int) ON COMMIT DELETE ROWS",
      "CREATE TEMP TABLE okd_t(t text default 'on commit drop') ON COMMIT PRESERVE ROWS",
      "CREATE OR REPLACE TEMPORARY VIEW okd_v AS SELECT 1 a",
      "CREATE OR REPLACE TEMP RECURSIVE VIEW okd_v(n) AS VALUES (1)",
      "CREATE TEMP SEQUENCE okd_s",
      "CREATE TABLE pg_temp.okd_t(i int)",
      'CREATE TABLE IF NOT EXISTS "pg_temp" . okd_t(i int)',
      "CREATE TYPE pg_temp.okd_e AS ENUM ('a')",
      "CREATE FUNCTION pg_temp.okd_f() RETURNS int LANGUAGE sql AS 'select 1'",
      "SELECT 1 a INTO TEMP okd_t",
      "SELECT 1 a INTO /* c */ TEMPORARY TABLE okd_t",
      "SELECT 1 a INTO pg_temp.okd_t",
      "WITH x AS (SELECT 1 a) SELECT a INTO LOCAL TEMP okd_t FROM x",
      "(SELECT 1 a INTO TEMP okd_t)",
      "EXPLAIN ANALYZE CREATE TEMP TABLE okd_t AS SELECT 1",
      "EXPLAIN (ANALYZE, COSTS OFF) SELECT 1 a INTO TEMP okd_t",
      "PREPARE okd AS SELECT 1",
      "PREPARE transaction AS SELECT 1",
      "DECLARE okd CURSOR WITH HOLD FOR SELECT 1",
      'declare "o k d" binary insensitive no scroll cursor /* c */ with hold for select 1',
      "LOAD 'auto_explain'",
    ],
    allowed: [
      "CREATE TEMP TABLE okd_drop(i int) ON COMMIT DROP",
      "CREATE TEMPORARY TABLE okd_drop ON COMMIT DROP AS SELECT 1 a",
      "EXPLAIN CREATE TEMP TABLE okd_t AS SELECT 1",
      "select 'into temp okd' as words",
      "select $$into temp okd$$ as words",
      "select 1 as temperature -- into temp okd",
      "create table if not exists okd_temporal(temp int default 0)",
      "drop table if exists okd_temporal",
    ],
  },
  mysql: { engine: mysql, variable: "OKDRIVER_MYSQL", refused: FAMILY_REFUSED, allowed: FAMILY_ALLOWED },
  mariadb: {
    engine: mariadb,
    variable: "OKDRIVER_MARIADB",
    refused: [...FAMILY_REFUSED, "CREATE OR REPLACE TEMPORARY TABLE okd_t(i int)", "CREATE OR REPLACE TEMPORARY SEQUENCE okd_s", "CREATE /*M! TEMPORARY */ TABLE okd_t(i int)", "ANALYZE SELECT 1 INTO @okd"],
    allowed: FAMILY_ALLOWED,
  },
};

const CONDITION = "session-statement-on-pooled-query";

describe("contract: statements that leave state", () => {
  for (const [name, { engine, variable, refused, allowed }] of Object.entries(CASES)) {
    test(`session.refused-on-pooled-query: ${name} recognises them by their words`, () => {
      for (const sql of refused) expect([sql, engine.refusedOnPooled?.(sql)]).toEqual([sql, CONDITION]);
      for (const sql of allowed) expect([sql, engine.refusedOnPooled?.(sql)]).toEqual([sql, undefined]);
    });

    // Each comment used to double the time of a failing match.
    test(`session.refused-on-pooled-query: ${name} reads past many comments in linear time`, () => {
      const comments = "/* c */".repeat(1000);
      expect(engine.refusedOnPooled?.(`${comments} select 1`)).toBeUndefined();
      expect(engine.refusedOnPooled?.(`select 1 ${comments}`)).toBeUndefined();
      expect(engine.refusedOnPooled?.(`${comments} set x = 1`)).toBe(CONDITION);
    }, 5000);

    const at = server(serverVariable(variable));
    const open = (behindPooler = false) =>
      createWirePool(engine, tcpTransport(), {
        max: 1,
        endpoint: at!.endpoint,
        credentials: at!.credentials,
        endpointProfile: behindPooler ? (name === "postgres" ? { pooler: "pgbouncer", mode: "transaction" } : { pooler: "proxysql", mode: "transaction" }) : {},
      });
    const condition = (p: Promise<unknown>): Promise<string> => p.then(() => "ran", (e: { condition?: string; vendor?: { code?: unknown } }) => e.condition ?? String(e.vendor?.code));
    /** A temporary table of the name of a real one, read by whoever comes next. */
    const shadow = async (on: Queryable): Promise<number> => (await on.query("select i from okd_shadow", [], { rows: "array" })).rows.length;

    test.skipIf(at === null)(`session.refused-on-pooled-query: ${name} keeps the next caller's tables, and a held connection accepts the statement`, async () => {
      const pool = open();
      await pool.query("drop table if exists okd_shadow");
      await pool.query("create table okd_shadow(i int)");
      await pool.query("insert into okd_shadow values (1)");
      await pool.query("create table if not exists okd_real(i int)");
      const temporary = name === "postgres" ? "CREATE TEMP TABLE okd_shadow(i int)" : "CREATE TEMPORARY TABLE okd_shadow(i int)";
      expect(await condition(pool.query(temporary))).toBe(CONDITION);
      expect(await shadow(pool)).toBe(1);
      const conn = await pool.connect();
      await conn.query(temporary);
      expect(await shadow(conn)).toBe(0);
      conn.release();
      expect(await shadow(pool)).toBe(1);
      await pool.transaction(async (tx) => {
        await tx.query(temporary);
        expect(await shadow(tx)).toBe(0);
      });
      expect(await shadow(pool)).toBe(1);
      for (const sql of allowed) expect([sql, await condition(pool.query(sql))]).toEqual([sql, "ran"]);
      await pool.query("drop table okd_shadow");
      await pool.query("drop table okd_real");
      await pool.close();
    });

    if (name === "postgres") {
      test.skipIf(at === null)("session.refused-on-pooled-query: postgres behind shared backends, what ends with its transaction still runs", async () => {
        const pool = open(true);
        await pool.transaction(async (tx) => {
          await tx.query("CREATE TEMP TABLE okd_drop(i int) ON COMMIT DROP");
          await tx.query("insert into okd_drop values (1)");
          await tx.query("DECLARE okd CURSOR FOR select i from okd_drop");
          expect((await tx.query("FETCH 1 FROM okd", [], { rows: "array" })).rows).toEqual([[1]]);
          for (const sql of ["CREATE TEMP TABLE okd_kept(i int)", "SELECT 1 a INTO TEMP okd_kept", "DECLARE k CURSOR WITH HOLD FOR SELECT 1", "PREPARE okd AS SELECT 1"]) {
            expect([sql, await condition(tx.query(sql))]).toEqual([sql, "session-state-refused"]);
          }
        });
        await pool.close();
      });
    }
  }
});
