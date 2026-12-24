// ProxySQL, run once per configuration that tools/matrix/run.ts loads (ADR 073): as its image ships it,
// with two backend connections, with a `server_version` of its own, with a query cache rule over the
// login's read-back, and with `fast_forward`. None has a rule that keeps multiplexing on. A test named
// `known: ` holds an open finding and fails once that is fixed.
import { describe, expect, test } from "bun:test";
import { builtInMonitor } from "../../conformance/host.ts";
import type { Queryable, TransactionState } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { failure } from "../contract/conformance.ts";
import { at, direct, engine, open, second, sharedBackend } from "./pooled.ts";

const variant = process.env.OKDRIVER_PROXYSQL_VARIANT;
const VERSION = variant === "default" || variant === "pool" ? "5.5.30" : "8.4.13";

const value = async (on: Queryable, sql: string): Promise<string> => String(((await on.query(sql, [], { rows: "array" })).rows[0] as unknown[])[0]);

/** A login with no declaration: what the driver finds out by itself, and the two ids. */
async function login() {
  const { pool } = open({ endpointProfile: {}, connectTimeoutMs: 5000 });
  const conn = await pool.connect();
  const seen = {
    version: conn.serverInfo.version,
    pooler: conn.serverInfo.pooler,
    cancel: conn.capabilities.cancel,
    // ProxySQL answers the first itself, with the id of its greeting; the second is the backend's.
    greeting: await value(conn, "select connection_id()"),
    backend: await value(conn, "select connection_id() as id, 1 as one"),
  };
  conn.release();
  await pool.close();
  return seen;
}

const TABLE = "okd_p";
/** Each is run in a transaction behind one insert. */
const PROCEDURES: Readonly<Record<string, string>> = {
  commits: "begin commit; start transaction; end",
  rolls_back: "begin rollback; start transaction; end",
  commit_only: "commit",
  fails: "begin commit; start transaction; signal sqlstate '45000'; end",
  zone: "set time_zone = '+05:00'",
};

/** A statement that ends the transaction: whether the status flags show it, and what `transaction()` says. */
const ENDS: readonly (readonly [sql: string, flags: "seen" | "not seen", state: TransactionState, left: number])[] = [
  ["COMMIT", "seen", "committed", 1],
  ["ROLLBACK", "seen", "rolled-back", 0],
  [`create table ${TABLE}_ddl (i int)`, "seen", "implicitly-committed", 1],
  [`call ${TABLE}_commit_only()`, "seen", "unknown", 1],
  ["BEGIN", "not seen", "implicitly-committed", 1],
  ["start transaction", "not seen", "implicitly-committed", 1],
  ["COMMIT AND CHAIN", "not seen", "committed", 1],
  ["ROLLBACK AND CHAIN", "not seen", "rolled-back", 0],
  [`call ${TABLE}_commits()`, "not seen", "unknown", 1],
  [`call ${TABLE}_rolls_back()`, "not seen", "unknown", 0],
  [`call ${TABLE}_fails()`, "not seen", "unknown", 1],
];

/** A client that is not the driver, through ProxySQL. */
const foreign = () => builtInMonitor({ engine: "mysql", host: at!.endpoint.host, port: at!.endpoint.port, user: at!.credentials.user, database: at!.credentials.database! });

const PINS = "show variables where variable_name in ('character_set_client', 'character_set_results', 'time_zone')";
const pins = async (on: Queryable): Promise<unknown> => (await on.query(PINS, [], { rows: "array" })).rows;
const AS_PINNED = [["character_set_client", "utf8mb4"], ["character_set_results", "utf8mb4"], ["time_zone", "+00:00"]];

if (at === null || variant === undefined) describe.skip("proxysql (set by tools/matrix/run.ts)", () => void test("real pooler", () => {}));
else
  describe(`proxysql, ${variant}`, () => {
    if (variant !== "forward")
      test("capabilities.proxy-by-connection-id: the login is seen to be behind ProxySQL", async () => {
        const seen = await login();
        expect(seen.greeting).not.toBe(seen.backend);
        expect([seen.version, seen.pooler, seen.cancel]).toEqual([VERSION, "proxysql", "server-timeout-only"]);
      });

    if (variant === "default") {
      test("two clients share one backend and neither sees the other's state, as ProxySQL ships", sharedBackend);

      test("connection.pins-verified: each client keeps its pins on the shared backend when another one changes them", async () => {
        const a = open();
        const b = open();
        const other = await foreign();
        for (const sql of ["SET time_zone='+05:00'", "SET @@session.time_zone='+04:00'", "SET NAMES latin1"]) {
          await other.run(sql);
          expect(await other.run(PINS)).not.toEqual(AS_PINNED);
          expect(await pins(a.pool)).toEqual(AS_PINNED);
          expect(await pins(b.pool)).toEqual(AS_PINNED);
        }
        await other.close();
        await a.pool.close();
        await b.pool.close();
      });

      test("transaction.implicit-commit: without the tracker, what the flags miss is still not reported as the opposite", async () => {
        const monitor = await second();
        await monitor.run(`drop table if exists ${TABLE}, ${TABLE}_ddl`);
        await monitor.run(`create table ${TABLE} (id int primary key) engine=innodb`);
        for (const [name, body] of Object.entries(PROCEDURES)) {
          await monitor.run(`drop procedure if exists ${TABLE}_${name}`);
          await monitor.run(`create procedure ${TABLE}_${name}() ${body}`);
        }
        const count = async (): Promise<number> => Number((await monitor.run(`select count(*) from ${TABLE} where id = 1`))[0]![0]);
        const { pool } = open();
        for (const [sql, flags, state, left] of ENDS) {
          // What the status flags alone say, on a connection with no `transaction()` to watch it.
          await monitor.run(`delete from ${TABLE}`);
          await monitor.run(`drop table if exists ${TABLE}_ddl`);
          const conn = await pool.connect();
          await conn.query("START TRANSACTION");
          await conn.query(`insert into ${TABLE} values (1)`);
          await conn.query(sql).catch(() => {});
          expect([sql, conn.txStatus]).toEqual([sql, flags === "seen" ? "idle" : "in-transaction"]);
          conn.release();

          await monitor.run(`delete from ${TABLE}`);
          await monitor.run(`drop table if exists ${TABLE}_ddl`);
          const rejected = await failure(
            pool.transaction(async (tx) => {
              await tx.query(`insert into ${TABLE} values (1)`);
              await tx.query(sql).catch(() => {});
              await tx.query(`insert into ${TABLE} values (2)`);
            }),
          );
          expect([sql, rejected.transactionState, await count()]).toEqual([sql, state, left]);
          expect((await monitor.run(`select count(*) from ${TABLE} where id = 2`))[0]![0]).toBe(0);
        }
        await pool.close();
        await monitor.close();
      }, 30_000);

      test("transaction.ended-by-server: a deadlock behind ProxySQL is rolled back", async () => {
        const monitor = await second();
        await monitor.run(`drop table if exists ${TABLE}_d`);
        await monitor.run(`create table ${TABLE}_d (id int primary key, v int) engine=innodb`);
        await monitor.run(`insert into ${TABLE}_d values (1, 0), (2, 0)`);
        const rivals = createWirePool(engine, tcpTransport(), { max: 1, endpoint: direct!.endpoint, credentials: direct!.credentials });
        const rival = await rivals.connect();
        await rival.query("START TRANSACTION");
        // The heavier transaction survives.
        await rival.query(`insert into ${TABLE}_d values (10, 0), (11, 0), (12, 0), (13, 0), (14, 0)`);
        await rival.query(`update ${TABLE}_d set v = 2 where id = 2`);
        const { pool } = open();
        let late: unknown;
        const rejected = failure(
          pool.transaction(async (tx) => {
            await tx.query(`update ${TABLE}_d set v = 1 where id = 1`);
            await tx.query(`update ${TABLE}_d set v = 1 where id = 2`).catch(() => {});
            // Were the transaction still taken for open, this would run as autocommit.
            late = await failure(tx.query(`insert into ${TABLE}_d values (100, 0)`));
          }),
        );
        await Bun.sleep(1000);
        await rival.query(`update ${TABLE}_d set v = 2 where id = 1`);
        const error = await rejected;
        expect([error.class, error.transactionState, (late as typeof error).condition]).toEqual(["deadlock", "rolled-back", "transaction-ended"]);
        expect((await monitor.run(`select count(*) from ${TABLE}_d where id = 100`))[0]![0]).toBe(0);
        await rival.query("ROLLBACK");
        rival.release();
        await rivals.close();
        await pool.close();
        await monitor.close();
      }, 20_000);

      test("transaction.status-from-server: what ProxySQL answers itself does not end a transaction", async () => {
        const { pool } = open();
        const seen = await pool.transaction(async (tx) => {
          const rows: string[] = [];
          for (const sql of ["select @@version_comment limit 1", "SELECT CONNECTION_ID()", "SELECT LAST_INSERT_ID()", "select USER()"]) rows.push(await value(tx, sql));
          return rows;
        });
        expect(seen[0]).toBe("(ProxySQL)");
        await pool.close();
      });

      // Last: it leaves the backend as the procedure set it until another client's query.
      test("known: a time_zone set inside a procedure stays on the shared backend, and the next client reads it", async () => {
        const { pool } = open();
        expect(await pins(pool)).toEqual(AS_PINNED);
        // A second client with the same pins: ProxySQL does not see what the procedure changes.
        const same = open();
        const conn = await same.pool.connect();
        await conn.query(`call ${TABLE}_zone()`);
        conn.release();
        expect(await pins(pool)).toContainEqual(["time_zone", "+05:00"]);
        // A client with another zone makes ProxySQL set it on the backend again.
        const other = await foreign();
        await other.run("SET time_zone='+01:00'");
        await other.run("select 1");
        expect(await pins(pool)).toEqual(AS_PINNED);
        await other.close();
        await same.pool.close();
        await pool.close();
      });
    }

    if (variant === "pool")
      test("a pool of 20 on two backends: every query is answered and the backends stay at two", async () => {
        const monitor = await second();
        const backends = async (): Promise<number> => Number((await monitor.run("select count(*) from information_schema.processlist where db = 'okd' and id <> connection_id()"))[0]![0]);
        const { pool, fault } = open({ max: 20 });
        let most = 0;
        let running = true;
        const watching = (async () => {
          for (; running; await Bun.sleep(20)) most = Math.max(most, await backends());
        })();
        const answers = await Promise.all(Array.from({ length: 400 }, (_, i) => value(pool, `select ${i} + sleep(0.01)`)));
        running = false;
        await watching;
        expect(answers).toEqual(Array.from({ length: 400 }, (_, i) => String(i)));
        expect([fault.opened, fault.closed, most, await backends()]).toEqual([20, 0, 2, 2]);
        await pool.close();
        await monitor.close();
      }, 60_000);

    if (variant === "version")
      test("capabilities.proxy-by-connection-id: a login whose two ids are equal is still behind ProxySQL", async () => {
        let seen = await login();
        // ProxySQL counts its sessions up, one per login, towards the id of the one backend connection.
        for (let i = 0; i < 600 && Number(seen.greeting) < Number(seen.backend); i++) seen = await login();
        expect(seen.greeting).toBe(seen.backend);
        expect([seen.pooler, seen.cancel]).toEqual(["proxysql", "server-timeout-only"]);
      }, 60_000);

    if (variant === "cache")
      test("the cache rule answers for the backend: two clients read one value of uuid()", async () => {
        const read = async (): Promise<unknown> => {
          const { pool } = open();
          const rows = (await pool.query("select uuid() as u, connection_id() as c")).rows;
          await pool.close();
          return rows;
        };
        expect(await read()).toEqual(await read());
      });

    // With `fast_forward` the backend answers everything, `@@version_comment` too: only the ids differ.
    // The connection then has its backend to itself, so an id that happened to be equal would be its own.
    if (variant === "forward")
      test("capabilities.proxy-by-connection-id: with fast_forward the login is seen by the two ids", async () => {
        const seen = await login();
        expect([seen.version, seen.pooler, seen.cancel, seen.greeting === seen.backend]).toEqual([VERSION, "proxy", "server-timeout-only", true]);
      });
  });
