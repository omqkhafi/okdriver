// A transaction the server ended never reports success (ADR 067). The deadlock and the implicit commit are
// done by real servers, set as for the other contract tests. The status test reads packets written here by
// the protocol's definition into the real core.
import { describe, expect, test } from "bun:test";
import { createPool as mariadbPool } from "../../src/entry/mariadb/index.ts";
import { createPool as mysqlPool, mysql } from "../../src/entry/mysql/index.ts";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { MysqlFamilyCore } from "../../src/engines/mysql-family/index.ts";
import type { PoolOptions, TxStatus } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { failure } from "./conformance.ts";
import { faulty, server, sleep } from "./wire.ts";

/** Sequence number and payload behind the three length bytes. */
const packet = (...payload: number[]): Buffer => Buffer.from([payload.length, 0, 0, 1, ...payload]);
const IN_TRANS = 1, AUTOCOMMIT = 2;
const ok = (status: number, header = 0x00): Buffer => packet(header, 0, 0, status, 0, 0, 0);
/** 1213, SQLSTATE 40001. An ERR packet has no status flags. */
const deadlock = packet(0xff, 0xbd, 0x04, 0x23, ...Buffer.from("40001"), ...Buffer.from("Deadlock"));
/** One column of one row, then the OK that ends a result set under DEPRECATE_EOF. */
const column = packet(3, ...Buffer.from("def"), 0, 0, 0, 1, 0x61, 0, 0x0c, 33, 0, 1, 0, 0, 0, 0xfd, 0, 0, 0, 0, 0);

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
  // The greeting, the login's OK and the pins' answers bring the core to where statements are read.
  feed(packet(10, ...Buffer.from("8.4.0"), 0, 7, 0, 0, 0));
  feed(ok(AUTOCOMMIT));
  feed(ok(AUTOCOMMIT));
  feed(ok(AUTOCOMMIT));
  // The read-back of the pins: its values are wrong here, which the sink reports and the test ignores.
  feed(packet(1));
  feed(column);
  feed(ok(AUTOCOMMIT, 0xfe));
  seen.length = 0;
  const ask = (answer: Buffer): void => {
    core.query("x", [], "array");
    feed(answer);
  };

  ask(ok(IN_TRANS | AUTOCOMMIT));
  ask(ok(AUTOCOMMIT));
  // A result set's last packet carries the flags too.
  core.query("x", [], "array");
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
  core.query("x", [], "array");
  core.query("y", [], "array");
  feed(deadlock);
  feed(ok(AUTOCOMMIT));
  expect([written, seen]).toEqual([[], [["failure", "unknown"], ["result", "idle"]]]);
});

const engines = [
  { name: "mysql", engine: mysql, createPool: mysqlPool, at: server(process.env.OKDRIVER_MYSQL) },
  { name: "mariadb", engine: mariadb, createPool: mariadbPool, at: server(process.env.OKDRIVER_MARIADB) },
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
  });
}
