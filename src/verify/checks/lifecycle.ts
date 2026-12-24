// Handles, transactions, releases.
import type { SubjectPool, SubjectQueryable } from "../adapter.ts";
import { settled, sleep, type Check, type Probe } from "../harness.ts";

const ALL = ["postgres", "mysql", "mariadb", "sqlite"] as const;
const WIRE = ["postgres", "mysql", "mariadb"] as const;

const ignore = (): void => {};
const insert = (table: string, n: number): string => `insert into ${table} values (${n})`;

/**
 * The driver's own transaction around these statements. A statement that fails is swallowed, so what the
 * call then claims is the driver's. `abandon` throws out of the callback.
 */
function transact(t: Probe, pool: SubjectPool, statements: readonly string[], abandon?: Error, options?: { verifiableCommit: boolean }): Promise<unknown> {
  const sync = t.subject.transactionCallback === "sync";
  const finish = (): string => {
    if (abandon !== undefined) throw abandon;
    return "done";
  };
  return pool.transaction!(
    sync
      ? (tx: SubjectQueryable) => {
          for (const sql of statements) void tx.query(sql).catch(ignore);
          return finish();
        }
      : async (tx: SubjectQueryable) => {
          for (const sql of statements) await tx.query(sql).catch(ignore);
          return finish();
        },
    options,
  );
}

/** A held connection is lost, and the server was told to end it. */
async function lostHandle(t: Probe) {
  const pool = await t.open();
  const conn = await t.connect(pool);
  const id = await t.sessionId(conn);
  await t.kill(id);
  await sleep(200);
  return { pool, conn, id };
}

/** A transaction whose COMMIT reaches the server and whose answer does not. */
async function lostCommit(t: Probe, verifiable: boolean) {
  const table = await t.table();
  const relay = await t.relay();
  const pool = await t.open({}, relay.target);
  await t.answers(pool.query("select 1"), "the first query");
  relay.cutAtClientText("commit");
  const failure = await t.fails(transact(t, pool, [insert(table, 1)], undefined, verifiable ? { verifiableCommit: true } : undefined), "transaction() whose COMMIT got no answer");
  for (let i = 0; i < 50 && (await t.values(table)).length === 0; i++) await sleep(20);
  t.same(await t.values(table), [1], "the server to have committed");
  return failure;
}

export const LIFECYCLE_CHECKS: readonly Check[] = [
  {
    id: "connection.single-socket",
    engines: WIRE,
    needs: ["held-connection"],
    async run(t) {
      const table = await t.table();
      const pool = await t.open();
      const conn = await t.connect(pool);
      const id = await t.sessionId(conn);
      t.same(await t.sessionId(conn), id, "the same server session on the second call,");
      await t.kill(id);
      await sleep(200);
      await t.fails(conn.query("select 1"), "a call after the socket was lost");
      await t.fails(conn.query(insert(table, 1)), "a later write on the same handle");
      t.same(await t.values(table), [], "no write after the loss,");
      await settled(conn.release() as Promise<unknown>, 3000);
    },
  },
  {
    id: "handle.release-generation",
    engines: ALL,
    needs: ["held-connection"],
    async run(t) {
      const table = await t.table();
      const pool = await t.open();
      const first = await t.connect(pool);
      await t.answers(Promise.resolve(first.release()), "release()");
      await t.fails(Promise.resolve(first.release()), "a second release");
      await t.fails(first.query(insert(table, 1)), "a statement after release");
      t.same(await t.values(table), [], "nothing sent by the released handle,");
      const second = await t.connect(pool);
      await settled(Promise.resolve(first.release()), 1000);
      // With one connection, a third checkout must wait while the second holds it.
      const third = second && pool.connect!();
      const got = await settled(third, 500);
      t.ok(got.state === "pending", "the old handle's release leaves the next holder's connection alone", got.state === "resolved" ? "another caller got the connection the next holder has" : "connect() failed");
      await t.answers(second.query(insert(table, 2)), "the next holder's statement");
      t.same(await t.values(table), [2], "the next holder's write,");
      await t.answers(Promise.resolve(second.release()), "release()");
      await t.answers(Promise.resolve((await t.answers(third, "the queued connect()")).release()), "release()");
    },
  },
  {
    id: "handle.broken-never-reconnects",
    engines: WIRE,
    needs: ["held-connection"],
    async run(t) {
      const { conn } = await lostHandle(t);
      await t.fails(conn.query("select 1"), "a call on the lost handle");
      const before = await t.sessions();
      await t.fails(conn.query("select 1"), "a second call on the lost handle");
      const opened = (await t.sessions()).filter((id) => !before.includes(id));
      t.same(opened.length, 0, "connections opened for the lost handle:");
      const released = await settled(Promise.resolve().then(() => conn.release()), 3000);
      t.ok(released.state === "resolved", "release() of a lost handle does not throw", released.state === "rejected" ? String(released.error) : "still pending");
    },
  },
  {
    id: "transaction.commit-and-rollback",
    engines: ALL,
    needs: ["transaction"],
    async run(t) {
      const table = await t.table();
      const pool = await t.open();
      await t.answers(transact(t, pool, [insert(table, 1)]), "transaction() whose callback resolves");
      t.same(await t.values(table), [1], "committed rows");
      await t.fails(transact(t, pool, [insert(table, 2)], new Error("okd-abandon")), "transaction() whose callback throws");
      t.same(await t.values(table), [1], "committed rows after the rollback");
    },
  },
  {
    id: "transaction.end-is-last",
    engines: ALL,
    needs: ["transaction", "transaction-handle"],
    async run(t) {
      const table = await t.table();
      const pool = await t.open();
      let unawaited: Promise<unknown> = Promise.resolve();
      let late!: () => Promise<unknown>;
      await t.fails(
        pool.transaction!(async (tx) => {
          unawaited = tx.query(insert(table, 3)).catch(ignore);
          late = () => tx.query(insert(table, 4));
          throw new Error("okd-abandon");
        }),
        "transaction() whose callback throws",
      );
      await t.answers(unawaited, "the unawaited statement");
      await t.fails(late(), "a statement sent after the callback ended");
      t.same(await t.values(table), [], "rows left");
    },
  },
  {
    id: "transaction.status-from-server",
    engines: ALL,
    needs: ["held-connection", "tx-status"],
    async run(t) {
      const table = await t.table("i int primary key");
      const pool = await t.open();
      const conn = await t.connect(pool);
      const status = (): string => conn.txStatus!();
      const step = async (sql: string, expected: string): Promise<void> => {
        await settled(conn.query(sql), 8000);
        // A driver may settle the call before the server's ready message arrives.
        await sleep(100);
        t.same(status(), expected, `the status after \`${sql}\` to be`);
      };
      t.same(status(), "idle", "the status at first to be");
      await step("/* c */ begin", "in-transaction");
      await step("/* c */ rollback", "idle");
      await step("begin", "in-transaction");
      await step(insert(table, 1), "in-transaction");
      // The server ends or fails the transaction, and the SQL text says neither.
      if (t.engine === "postgres") await step("select 1 / 0", "failed");
      else if (t.engine === "sqlite") await step(`insert or rollback into ${table} values (1)`, "idle");
      else await step(`create index ${table}_x on ${table} (i)`, "idle");
    },
  },
  {
    id: "transaction.ended-by-server",
    engines: ALL,
    needs: ["transaction"],
    async run(t) {
      const table = await t.table();
      const pool = await t.open();
      const got = await settled(transact(t, pool, [insert(table, 1), "commit", insert(table, 2)]), 8000);
      const rows = await t.values(table);
      t.ok(got.state === "rejected" && !rows.includes(2), "transaction() rejects and nothing sent after the end is in the database", `transaction() ${got.state}, rows ${rows.join(", ") || "none"}`);
    },
  },
  {
    id: "transaction.implicit-commit",
    engines: ["mysql", "mariadb"],
    needs: ["transaction"],
    policy: "reporting an implicit commit as a transaction state is OKDriver's (ADR 067)",
    async run(t) {
      const table = await t.table();
      const other = await t.table();
      const pool = await t.open();
      const failure = await t.fails(transact(t, pool, [insert(table, 1), `create index ${other}_x on ${other} (i)`]), "transaction() with a DDL statement inside");
      t.same(failure.transactionState, "implicitly-committed", "the transaction state to be");
      t.same(await t.values(table), [1], "committed rows");
    },
  },
  {
    id: "transaction.rollback-never-overtakes",
    engines: WIRE,
    needs: ["held-connection"],
    async run(t) {
      const table = await t.table();
      const slow = t.engine === "postgres" ? `insert into ${table} select 1 from (select pg_sleep(0.4)) s` : `insert into ${table} select 1 from (select sleep(0.4) as s) q`;
      const pool = await t.open();
      const conn = await t.connect(pool);
      await t.answers(conn.query("begin"), "begin");
      const write = conn.query(slow).catch(ignore);
      const rollback = conn.query("rollback").catch(ignore);
      await t.answers(Promise.all([write, rollback]), "the write and the ROLLBACK behind it");
      t.same(await t.values(table), [], "rows after a ROLLBACK asked during the write:");
      await t.answers(conn.query("begin"), "begin");
      const second = conn.query(slow).catch(ignore);
      await t.answers(Promise.resolve(conn.release()), "release() during a write");
      await t.answers(second, "the write");
      // What a transaction left open would commit shows the write.
      const next = await t.connect(pool);
      await t.answers(next.query("commit"), "the next holder's commit").catch(ignore);
      t.same(await t.values(table), [], "rows after a release asked during the write:");
    },
  },
  {
    id: "transaction.commit-outcome-unknown",
    engines: WIRE,
    needs: ["transaction"],
    policy: "a typed outcome for a lost COMMIT is OKDriver's (ADR 067)",
    async run(t) {
      const failure = await lostCommit(t, false);
      t.same(failure.statementOutcome, "unknown", "the statement outcome to be");
    },
  },
  {
    id: "transaction.resolve-outcome",
    engines: ["postgres"],
    needs: ["transaction", "resolve-outcome"],
    policy: "a lookup of a lost COMMIT is OKDriver's (ADR 067)",
    async run(t) {
      const failure = await lostCommit(t, true);
      t.ok(failure.token !== undefined, "the error carries a token", failure);
      const pool = await t.open();
      let answer = "unknown";
      for (let i = 0; i < 20 && answer !== "committed"; i++) {
        answer = await t.answers(pool.resolveOutcome!(failure.token), "resolveOutcome()");
        if (answer !== "committed") await sleep(50);
      }
      t.same(answer, "committed", "resolveOutcome to answer");
    },
  },
  {
    id: "release.reset-rolls-back",
    engines: ALL,
    needs: ["held-connection"],
    async run(t) {
      const modes = t.offers("reset-modes") ? (["all", "none"] as const) : ([undefined] as const);
      for (const reset of modes) {
        const table = await t.table();
        const pool = await t.open();
        const conn = await t.connect(pool);
        await t.answers(conn.query("begin"), "begin");
        await t.answers(conn.query(insert(table, 5)), "the write");
        await t.answers(Promise.resolve(conn.release(reset === undefined ? undefined : { reset })), "release()");
        const next = await t.connect(pool);
        await t.answers(next.query(insert(table, 6)), "the next holder's write");
        // In a transaction left open neither row is committed.
        t.same(await t.values(table), [6], "committed rows after the next holder wrote 6:");
        await t.answers(Promise.resolve(next.release()), "release()");
      }
    },
  },
  {
    id: "release.pool-never-returns-open-transaction",
    engines: ALL,
    needs: ["pool"],
    async run(t) {
      const table = await t.table();
      const pool = await t.open();
      // A driver may refuse it; then nothing was left open.
      await settled(pool.query("begin"), 8000);
      await t.answers(pool.query(insert(table, 7)), "the pooled write after a pooled BEGIN");
      t.same(await t.values(table), [7], "committed rows:");
    },
  },
  {
    id: "release.never-fails-the-committed",
    engines: WIRE,
    needs: ["held-connection"],
    async run(t) {
      const table = await t.table();
      const pool = await t.open();
      const conn = await t.connect(pool);
      for (const sql of ["begin", insert(table, 1), "commit"]) await t.answers(conn.query(sql), sql);
      const id = await t.sessionId(conn);
      await t.kill(id);
      await sleep(200);
      const released = await settled(Promise.resolve().then(() => conn.release()), 5000);
      t.ok(released.state === "resolved", "release() of a connection lost after COMMIT does not throw", released.state === "rejected" ? t.failure(released.error).message : "still pending");
      t.same(await t.values(table), [1], "committed rows");
      t.ok((await t.sessionId(pool)) !== id, "the lost connection is not pooled", "it answered again");
    },
  },
];
