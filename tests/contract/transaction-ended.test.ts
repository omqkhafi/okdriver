// A transaction the server ended never reports success (ADR 067). The deadlock and the implicit commit are
// done by real servers, set as for the other contract tests. The status test reads packets written here by
// the protocol's definition into the real core.
import { describe, expect, test } from "bun:test";
import { createPool as mariadbPool } from "../../src/entry/mariadb/index.ts";
import { createPool as mysqlPool, mysql } from "../../src/entry/mysql/index.ts";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { MysqlFamilyCore } from "../../src/engines/mysql-family/index.ts";
import type { LoginFacts, PoolOptions, TxStatus } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { failure } from "./conformance.ts";
import { faulty, server, serverVariable, sleep } from "./wire.ts";

/** Sequence number and payload behind the three length bytes. */
const packet = (...payload: number[]): Buffer => Buffer.from([payload.length, 0, 0, 1, ...payload]);
const IN_TRANS = 1, AUTOCOMMIT = 2;
const ok = (status: number, header = 0x00): Buffer => packet(header, 0, 0, status, 0, 0, 0);
/** 1213, SQLSTATE 40001. An ERR packet has no status flags. */
const deadlock = packet(0xff, 0xbd, 0x04, 0x23, ...Buffer.from("40001"), ...Buffer.from("Deadlock"));
/** One column of one row, then the OK that ends a result set under DEPRECATE_EOF. */
const column = packet(3, ...Buffer.from("def"), 0, 0, 0, 1, 0x61, 0, 0x0c, 33, 0, 1, 0, 0, 0, 0xfd, 0, 0, 0, 0, 0);
const value = (s: string): number[] => [s.length, ...Buffer.from(s)];
/** The two answers of the login's last flight: the server's `@@version_comment`, then `SHOW VARIABLES`. */
const readBack = (connectionId: string): Buffer[] => [
  packet(1), column, packet(...value("a server")), ok(AUTOCOMMIT, 0xfe),
  packet(2), column, column,
  ...([["character_set_client", "utf8mb4"], ["character_set_connection", "utf8mb4"], ["character_set_results", "utf8mb4"], ["pseudo_thread_id", connectionId], ["time_zone", "+00:00"]] as const).map(([name, v]) => packet(...value(name), ...value(v))),
  ok(AUTOCOMMIT, 0xfe),
];

test("transaction.status-from-server: txStatus follows SERVER_STATUS_IN_TRANS, also after an error", () => {
  const written: number[] = [];
  const seen: [string, TxStatus][] = [];
  const core = new MysqlFamilyCore(
    {
      reply: (bytes) => written.push(bytes[4] as number),
      loggedIn: () => {},
      result: (_, tx) => seen.push(["result", tx]),
      failure: (_, tx) => seen.push(["failure", tx]),
    },
    { alloc: (n: number) => Buffer.alloc(n), byteLength: (s: string) => Buffer.byteLength(s) } as never,
    { user: "u", password: () => undefined },
    { collation: 45 },
  );
  const feed = (b: Buffer): void => core.receive(b as never, 0, b.length);
  // The greeting, the login's OK, the pins' answers and the read-back bring the core to where statements
  // are read.
  feed(packet(10, ...Buffer.from("8.4.0"), 0, 7, 0, 0, 0, ...Buffer.alloc(11))); // to the end of its fixed fields
  feed(ok(AUTOCOMMIT));
  feed(ok(AUTOCOMMIT));
  feed(ok(AUTOCOMMIT));
  for (const b of readBack("7")) feed(b);
  seen.length = 0;
  // A `select` cannot end a transaction, so it is not put between savepoints (ADR 076).
  const ask = (answer: Buffer): void => {
    core.query("select x", [], "array");
    feed(answer);
  };

  ask(ok(IN_TRANS | AUTOCOMMIT));
  ask(ok(AUTOCOMMIT));
  // A result set's last packet carries the flags too.
  core.query("select x", [], "array");
  for (const b of [packet(1), column, packet(1, 0x61), ok(IN_TRANS, 0xfe)]) feed(b);
  expect(seen).toEqual([["result", "in-transaction"], ["result", "idle"], ["result", "in-transaction"]]);

  // An error is not reported until the server has said what it left: a ping, whose OK has the flags.
  for (const [flags, tx] of [[IN_TRANS, "in-transaction"], [0, "idle"]] as const) {
    ask(ok(IN_TRANS));
    seen.length = written.length = 0;
    ask(deadlock);
    expect([written, seen]).toEqual([[0x0e], []]);
    feed(ok(flags));
    expect(seen).toEqual([["failure", tx]]);
  }

  // With a command written behind, nothing can be asked in order: unknown until its answer.
  ask(ok(IN_TRANS));
  seen.length = written.length = 0;
  core.query("select x", [], "array");
  core.query("select y", [], "array");
  feed(deadlock);
  feed(ok(AUTOCOMMIT));
  expect([written, seen]).toEqual([[], [["failure", "unknown"], ["result", "idle"]]]);
});

test("transaction.implicit-commit: without the tracker a new transaction is not seen, and the capability says partial", () => {
  const written: string[] = [];
  let facts: LoginFacts | undefined;
  const run = (capabilities: number): number => {
    written.length = 0;
    const core = new MysqlFamilyCore(
      {
        reply: (bytes) => written.push(Buffer.from(bytes).toString("latin1", 5)),
        loggedIn: (f) => (facts = f),
        result: () => {},
        failure: () => {},
      },
      { alloc: (n: number) => Buffer.alloc(n), byteLength: (s: string) => Buffer.byteLength(s) } as never,
      // With a database, so that the login sends no schema tracking (ADR 064 decision 7).
      { user: "u", database: "d", password: () => undefined },
      { collation: 45 },
    );
    const feed = (b: Buffer): void => core.receive(b as never, 0, b.length);
    // The greeting: version, thread id, challenge, filler, then the low and, last, the high capability flags.
    feed(packet(10, ...Buffer.from("8.4.0"), 0, 7, 0, 0, 0, ...new Array<number>(9).fill(0), 0, 0, 0, 0, 0, capabilities, 0));
    for (let i = 0; i < 3; i++) feed(ok(AUTOCOMMIT));
    for (const b of readBack("7")) feed(b);
    // The tracker is sent behind the read-back, once the two ids have shown no proxy.
    if (capabilities !== 0) feed(ok(AUTOCOMMIT));
    // An insert in a transaction, then a BEGIN: what a server with the tracker sends for them.
    for (const state of ["T___W___", "T_______"]) {
      core.query("x", [], "array");
      // Status 0x4001: state changed, in transaction. Then an empty message and one entry of type 5.
      feed(packet(0, 0, 0, 0x01, 0x40, 0, 0, 0, 11, 5, 9, 8, ...Buffer.from(state)));
    }
    return core.restarts;
  };
  // 0x80 in the high half is CLIENT_SESSION_TRACK.
  expect([run(0x80), written.filter((s) => s.includes("session_track")).length]).toEqual([1, 1]);
  expect([run(0), written.filter((s) => s.includes("session_track")).length]).toEqual([0, 0]);
  for (const engine of [mysql, mariadb]) expect(engine.capabilities(facts!, {}).implicitCommitDetection).toBe("partial");
});

const engines = [
  { name: "mysql", engine: mysql, createPool: mysqlPool, at: server(serverVariable("OKDRIVER_MYSQL")) },
  { name: "mariadb", engine: mariadb, createPool: mariadbPool, at: server(serverVariable("OKDRIVER_MARIADB")) },
];

for (const { name, engine, createPool, at } of engines) {
  if (at === null) {
    describe.skip(`transaction ended by the server: ${name}`, () => void test("real server", () => {}));
    continue;
  }
  const config = (o: PoolOptions = {}) => ({ ...o, endpoint: at.endpoint, credentials: at.credentials });
  const table = "okd_e";

  describe(`transaction ended by the server: ${name}`, () => {
    test("transaction.ended-by-server: a deadlock victim caught by the callback sends nothing more and rejects", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, config({ max: 1 }));
      const other = createPool(config({ max: 2 }));
      await other.query(`drop table if exists ${table}`);
      await other.query(`create table ${table} (id int primary key, v int) engine=innodb`);
      await other.query(`insert into ${table} values (1, 0), (2, 0)`);
      const rival = await other.connect();
      await rival.query("START TRANSACTION");
      // The heavier transaction survives: InnoDB rolls back the one that changed less.
      await rival.query(`insert into ${table} values (10, 0), (11, 0), (12, 0), (13, 0), (14, 0)`);
      await rival.query(`update ${table} set v = 2 where id = 2`);

      let caught: unknown, concurrent: unknown, late: unknown, blocked!: Promise<unknown>;
      const rejected = await failure(
        pool.transaction(async (tx) => {
          await tx.query(`update ${table} set v = 1 where id = 1`);
          blocked = rival.query(`update ${table} set v = 2 where id = 1`);
          await sleep(200);
          // The second is asked before the first is answered.
          const victim = tx.query(`update ${table} set v = 1 where id = 2`);
          const behind = tx.query(`insert into ${table} values (100, 1)`);
          caught = await failure(victim);
          concurrent = await failure(behind);
          late = await failure(tx.query(`insert into ${table} values (101, 1)`));
          return "returned";
        }),
      );
      await blocked;
      await rival.query("ROLLBACK");
      rival.release();

      expect([rejected.class, rejected.transactionState, rejected.retry, rejected.vendor?.code]).toEqual(["deadlock", "rolled-back", "safe-in-new-transaction", 1213]);
      expect(rejected.message).toContain("rolled back");
      expect(rejected).toBe(caught as typeof rejected);
      for (const refused of [concurrent, late] as (typeof rejected)[]) {
        expect([refused.condition, refused.statementOutcome, refused.transactionState]).toEqual(["transaction-ended", "not-sent", "rolled-back"]);
      }
      expect(fault.sent.filter((s) => /values \(10[01]|COMMIT|ROLLBACK/.test(s))).toEqual([]);
      // Nothing ran as autocommit, as another connection sees it.
      expect((await other.query(`select id, v from ${table} order by id`, [], { rows: "array" })).rows.map((r) => (r as unknown[]).map(Number))).toEqual([[1, 0], [2, 0]]);
      // The connection is pooled again and in order.
      expect((await pool.query("select 1 as a")).rows.length).toBe(1);
      await pool.close();
      await other.close();
    }, 20_000);

    test("transaction.implicit-commit: DDL inside transaction() rejects, and what came before is committed", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, config({ max: 1 }));
      const other = createPool(config({ max: 1 }));
      const count = async (): Promise<number> => Number(((await other.query(`select count(*) from ${table}`, [], { rows: "array" })).rows[0] as unknown[])[0]);
      await other.query(`drop table if exists ${table}, ${table}_ddl`);
      await other.query(`create table ${table} (id int) engine=innodb`);

      // The DDL succeeds; then one that fails, which has committed all the same.
      for (const [i, ddl] of [`create table ${table}_ddl (i int)`, `create table ${table} (i int)`].entries()) {
        fault.sent.length = 0;
        let late: unknown;
        const rejected = await failure(
          pool.transaction(async (tx) => {
            await tx.query(`insert into ${table} values (1)`);
            await tx.query(ddl).catch(() => {});
            late = await failure(tx.query(`insert into ${table} values (2)`));
          }),
        );
        expect([rejected.transactionState, rejected.retry]).toEqual(["implicitly-committed", "never"]);
        expect(rejected.message).toContain("the statements before this one are committed");
        expect([(late as typeof rejected).condition, (late as typeof rejected).statementOutcome, (late as typeof rejected).transactionState]).toEqual(["transaction-ended", "not-sent", "implicitly-committed"]);
        expect(fault.sent.filter((s) => /values \(2\)|COMMIT|ROLLBACK/.test(s))).toEqual([]);
        expect(await count()).toBe(i + 1);
      }

      // Thrown by the callback after the commit: the commit is still what is reported.
      const own = new Error("abandon");
      const rejected = await failure(
        pool.transaction(async (tx) => {
          await tx.query(`drop table ${table}_ddl`);
          throw own;
        }),
      );
      expect([rejected.transactionState, rejected.cause]).toEqual(["implicitly-committed", own]);

      // A transaction begun by hand: txStatus says that it is over.
      const conn = await pool.connect();
      await conn.query("START TRANSACTION");
      await conn.query(`create table ${table}_ddl (i int)`);
      expect(conn.txStatus).toBe("idle");
      conn.release();
      await other.query(`drop table ${table}_ddl`);
      await pool.close();
      await other.close();
    });

    test("transaction.implicit-commit: BEGIN inside transaction() rejects, and what came before is committed", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, config({ max: 1 }));
      const other = createPool(config({ max: 1 }));
      await other.query(`drop table if exists ${table}`);
      await other.query(`create table ${table} (id int) engine=innodb`);
      const ids = async (): Promise<number[]> => (await other.query(`select id from ${table} order by id`, [], { rows: "array" })).rows.map((r) => Number((r as unknown[])[0]));

      (await pool.connect()).release();
      // Also after the reset of a release, which turns the tracker off until it is set again.
      for (const [i, begin] of ["BEGIN", "start transaction"].entries()) {
        fault.sent.length = 0;
        let late: unknown;
        const rejected = await failure(
          pool.transaction(async (tx) => {
            await tx.query(`insert into ${table} values (${i})`);
            await tx.query(begin);
            late = await failure(tx.query(`insert into ${table} values (100)`));
          }),
        );
        expect([rejected.transactionState, rejected.retry]).toEqual(["implicitly-committed", "never"]);
        expect((late as typeof rejected).condition).toBe("transaction-ended");
        expect(fault.sent.filter((s) => /values \(100\)|COMMIT/.test(s))).toEqual([]);
        expect(await ids()).toEqual([0, 1].slice(0, i + 1));
      }

      // On a held connection the transaction opened in its place is rolled back.
      const held = await pool.connect();
      const rejected = await failure(
        held.transaction(async (tx) => {
          await tx.query(`insert into ${table} values (2)`);
          await tx.query("BEGIN");
        }),
      );
      expect([rejected.transactionState, held.txStatus]).toEqual(["implicitly-committed", "idle"]);
      held.release();
      await pool.close();
      await other.close();
    });

    // The server refuses the variable's name as written, so the login goes on without the tracker, which
    // is how a connection behind a proxy is: the savepoint around the statement is what tells (ADR 076).
    test("transaction.implicit-commit: without the tracker a new transaction is still seen", async () => {
      const fault = faulty(tcpTransport());
      const pool = createWirePool(engine, fault.open, config({ max: 1 }));
      const other = createPool(config({ max: 1 }));
      await other.query(`drop table if exists ${table}`);
      await other.query(`create table ${table} (id int primary key) engine=innodb`);
      const procedures = {
        commits: "begin commit; start transaction; end",
        rolls_back: "begin rollback; start transaction; end",
        commit_only: "commit",
        fails: "begin commit; start transaction; signal sqlstate '45000'; end",
        keeps: `insert into ${table} values (50)`,
      };
      for (const [name, body] of Object.entries(procedures)) {
        await other.query(`drop procedure if exists ${table}_${name}`);
        await other.query(`create procedure ${table}_${name}() ${body}`);
      }
      const ids = async (): Promise<number[]> => (await other.query(`select id from ${table} order by id`, [], { rows: "array" })).rows.map((r) => Number((r as unknown[])[0]));
      fault.next = { rewrite: ["transaction_info", "transaction_infX"] };
      (await pool.connect()).release({ reset: "none" });

      // Each ends the transaction after one insert and leaves what `left` holds.
      const ends = [
        ["BEGIN", "implicitly-committed", [1]],
        ["start transaction", "implicitly-committed", [1]],
        ["COMMIT AND CHAIN", "committed", [1]],
        ["ROLLBACK AND CHAIN", "rolled-back", []],
        ["/*! COMMIT AND CHAIN */", "unknown", [1]],
        [`call ${table}_commits()`, "unknown", [1]],
        [`call ${table}_rolls_back()`, "unknown", []],
        [`call ${table}_commit_only()`, "unknown", [1]],
        [`call ${table}_fails()`, "unknown", [1]],
      ] as const;
      for (const [sql, state, left] of ends) {
        await other.query(`delete from ${table}`);
        fault.sent.length = 0;
        let late: unknown;
        const rejected = await failure(
          pool.transaction(async (tx) => {
            await tx.query(`insert into ${table} values (1)`);
            await tx.query(sql).catch(() => {});
            late = await failure(tx.query(`insert into ${table} values (100)`));
          }),
        );
        expect([sql, rejected.transactionState, (late as typeof rejected).condition]).toEqual([sql, state, "transaction-ended"]);
        expect(fault.sent.filter((s) => /values \(100\)/.test(s))).toEqual([]);
        expect([sql, await ids()]).toEqual([sql, [...left]]);
      }

      // What keeps the transaction is not taken for its end: a procedure that does not commit, and the
      // caller's own savepoints.
      await other.query(`delete from ${table}`);
      await pool.transaction(async (tx) => {
        await tx.query(`call ${table}_keeps()`);
        await tx.query("savepoint mine");
        await tx.query(`insert into ${table} values (2)`);
        await tx.query("rollback to savepoint mine");
        await tx.query("release savepoint mine");
        await tx.query("set @x = 1");
      });
      expect(await ids()).toEqual([50]);
      await expect(
        pool.transaction(async (tx) => {
          await tx.query(`insert into ${table} values (3)`);
          await tx.query(`call ${table}_nothing_like_this()`);
        }),
      ).rejects.toMatchObject({ transactionState: "open" });
      expect(await ids()).toEqual([50]);
      for (const name of Object.keys(procedures)) await other.query(`drop procedure ${table}_${name}`);
      await other.query(`drop table ${table}`);
      await pool.close();
      await other.close();
    });

    test("transaction.implicit-commit: CALL that runs DDL and then deadlocks is not reported as rolled back", async () => {
      const pool = createPool(config({ max: 1 }));
      const other = createPool(config({ max: 2 }));
      await other.query(`drop table if exists ${table}, ${table}_ddl, ${table}_log`);
      await other.query(`drop procedure if exists ${table}_p`);
      await other.query(`create table ${table} (id int primary key, v int) engine=innodb`);
      await other.query(`create table ${table}_log (id int) engine=innodb`);
      await other.query(`insert into ${table} values (1, 0), (2, 0)`);
      // The DDL commits; the update then takes row 1 and waits for row 2 in a transaction of its own.
      await other.query(`create procedure ${table}_p() begin create table ${table}_ddl (i int); update ${table} set v = v + 1 where id in (1, 2); end`);
      const rival = await other.connect();
      await rival.query("START TRANSACTION");
      await rival.query(`insert into ${table} values (10, 0), (11, 0), (12, 0), (13, 0), (14, 0)`);
      await rival.query(`update ${table} set v = 2 where id = 2`);

      let call!: Promise<unknown>;
      const rejected = failure(
        pool.transaction(async (tx) => {
          await tx.query(`insert into ${table}_log values (1)`);
          call = tx.query(`call ${table}_p()`);
          await call;
        }),
      );
      await sleep(1000);
      await rival.query(`update ${table} set v = 2 where id = 1`);
      const error = await rejected;
      await rival.query("ROLLBACK");
      rival.release();

      // Neither the status nor the tracker tells this from a deadlock that rolled everything back.
      expect([error.class, error.transactionState, error.retry]).toEqual(["deadlock", "unknown", "never"]);
      // The DDL had committed what came before it.
      expect((await other.query(`select id from ${table}_log`)).rows.length).toBe(1);
      await other.query(`drop procedure ${table}_p`);
      await other.query(`drop table ${table}, ${table}_ddl, ${table}_log`);
      await pool.close();
      await other.close();
    }, 20_000);
  });
}
