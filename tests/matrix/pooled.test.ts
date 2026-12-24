// The suite of a pooled target (ADR 073). The shared contract tests kill and count server sessions, which a
// pooler does not survive. What the database holds is read by a second client on a direct connection.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Queryable } from "../../src/platform/contracts/index.ts";
import type { Monitor } from "../../src/verify/index.ts";
import { failure } from "../contract/conformance.ts";
import { at, backend, CHANGE, engineName, mode, open, pooler, second, sharedBackend, state } from "./pooled.ts";

const PG = engineName === "postgres";
const one = PG ? 1 : engineName === "mysql" ? 1n : 1;
const table = "okd_pooled";
/** Session state the driver refuses on a pooled statement. */
const refused = PG ? ["SET search_path = pg_catalog", "SET statement_timeout = 1234", "LISTEN okd"] : ["SET @okd = 1", "SET SESSION sql_mode = ''", "USE information_schema"];
/** MaxScale without connection sharing gives every client its own backend. */
const shares = !(pooler === "maxscale" && mode === "session");

/** What the login says by itself, with no declaration. */
const HEARD: Readonly<Record<string, string | null>> = { pgbouncer: "pgbouncer", pgdog: null, odyssey: null, proxysql: "proxysql", maxscale: "proxy" };

if (at === null) describe.skip("pooled target (set by tools/matrix/run.ts)", () => void test("real pooler", () => {}));
else
  describe(`pooled: ${pooler}, ${mode}`, () => {
    let monitor: Monitor;
    const count = async (): Promise<number> => Number((await monitor.run(`select count(*) from ${table}`))[0]![0]);
    beforeAll(async () => {
      monitor = await second();
      await monitor.run(`drop table if exists ${table}`);
      await monitor.run(`create table ${table} (i int)`);
    });
    afterAll(async () => {
      await monitor.run(`drop table if exists ${table}`);
      await monitor.close();
    });

    test("login, with and without a declaration", async () => {
      const silent = open({ endpointProfile: {} });
      const first = await silent.pool.connect();
      expect(first.serverInfo.pooler).toBe(HEARD[pooler] ?? null);
      first.release();
      await silent.pool.close();
      const { pool } = open();
      const conn = await pool.connect();
      expect([conn.serverInfo.pooler, conn.serverInfo.poolerMode]).toEqual([HEARD[pooler] ?? pooler, mode]);
      conn.release();
      await pool.close();
    });

    test("a query", async () => {
      const { pool } = open();
      expect((await pool.query("select 1 as a, 'x' as b, null as c")).rows).toEqual([{ a: one, b: "x", c: null }]);
      await pool.close();
    });

    if (PG)
      test("a parameter, bound and not interpolated", async () => {
        const { pool } = open();
        const value = "'; drop table okd_pooled; --";
        expect((await pool.query("select $1::text as s, $2::int as n", [value, 7])).rows).toEqual([{ s: value, n: 7 }]);
        await pool.close();
      });

    test("a transaction that commits, and one that rolls back", async () => {
      const { pool } = open();
      await pool.transaction(async (tx) => void (await tx.query(`insert into ${table} values (1)`)));
      expect(await count()).toBe(1);
      const boom = new Error("no");
      const failed = pool.transaction(async (tx) => {
        await tx.query(`insert into ${table} values (2)`);
        throw boom;
      });
      expect(await failed.catch((e: unknown) => e)).toBe(boom);
      expect(await count()).toBe(1);
      await pool.close();
    });

    test("session state on pool.query is refused before anything is sent", async () => {
      const { fault, pool } = open();
      await pool.query("select 1");
      for (const sql of refused) {
        const before = fault.sent.length;
        const error = await failure(pool.query(sql));
        expect([error.class, error.statementOutcome]).toEqual(["capability", "not-sent"]);
        expect(fault.sent.length).toBe(before);
      }
      await pool.close();
    });

    test.skipIf(mode !== "transaction")("session state on a held connection and in a transaction is refused before anything is sent (transaction mode)", async () => {
      const { fault, pool } = open();
      const nothingSent = async (on: Queryable): Promise<void> => {
        for (const sql of refused) {
          const before = fault.sent.length;
          const error = await failure(on.query(sql));
          expect([error.condition, error.statementOutcome]).toEqual(["session-state-refused", "not-sent"]);
          expect(fault.sent.length).toBe(before);
        }
      };
      const conn = await pool.connect();
      await nothingSent(conn);
      conn.release();
      await pool.transaction(nothingSent);
      await pool.close();
    });

    // ProxySQL shares a backend only under the rules that proxysql.test.ts loads, which runs this there.
    if (pooler !== "proxysql") {
      test.skipIf(mode !== "transaction")("two clients share one backend and neither sees the other's state (transaction mode)", sharedBackend);

      test.skipIf(mode !== "session" || !shares)("a client that takes over a backend does not see the state of the one before (session mode)", async () => {
        const a = open();
        const held = await a.pool.connect();
        const before = await backend(held);
        const clean = await state(held);
        await held.query(CHANGE);
        expect(await state(held)).not.toBe(clean);
        held.release();
        await a.pool.close();
        const b = open();
        expect(await backend(b.pool)).toBe(before);
        expect(await state(b.pool)).toBe(clean);
        await b.pool.close();
      });
    }

    test.skipIf(shares)("two clients have a backend each (no sharing)", async () => {
      const a = open();
      const b = open();
      const first = await a.pool.connect();
      const other = await b.pool.connect();
      const clean = await state(other);
      await first.query(CHANGE);
      expect(await backend(first)).not.toBe(await backend(other));
      expect(await state(other)).toBe(clean);
      first.release();
      other.release();
      await a.pool.close();
      await b.pool.close();
    });
  });
