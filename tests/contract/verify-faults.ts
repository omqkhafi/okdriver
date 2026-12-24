// One deliberately faulty adapter for each check of src/verify: OKDriver's adapter with one thing wrong.
// verify-faults.test.ts shows that the check passes without the fault and says `differs` with it.
import { builtInMonitor } from "../../conformance/host.ts";
import type { Monitor, Rows, Subject, SubjectConnection, SubjectPool, SubjectQueryable, Target } from "../../src/verify/index.ts";

export type Fault = (subject: Subject, target: Target) => Subject;

type PoolFault = (pool: SubjectPool, subject: Subject, target: Target) => SubjectPool;

const pools =
  (change: PoolFault, options: (o: Parameters<Subject["open"]>[1]) => Parameters<Subject["open"]>[1] = (o) => o): Fault =>
  (subject, target) => ({
    ...subject,
    open: async (at, o) => change(await subject.open(at, options(o)), subject, target),
  });

const connections = (change: (conn: SubjectConnection, subject: Subject, target: Target) => SubjectConnection | Promise<SubjectConnection>): Fault =>
  pools((pool, subject, target) => ({ ...pool, connect: async () => change(await pool.connect!(), subject, target) }));

/** The pool and every held connection answer through `change`. */
const queries = (change: (on: SubjectQueryable, ...call: Parameters<SubjectQueryable["query"]>) => Promise<Rows>): Fault =>
  pools((pool) => {
    const through = (on: SubjectQueryable): SubjectQueryable => ({ query: (...call) => change(on, ...call) });
    return { ...pool, ...through(pool) };
  });

const failures =
  (change: (failure: ReturnType<Subject["failure"]>) => ReturnType<Subject["failure"]>): Fault =>
  (subject) => ({ ...subject, failure: (error) => change(subject.failure(error)) });

const without =
  (name: "maxMessageBytes" | "connectTimeoutMs" | "pingAfterIdleMs" | "suspectAfterMs"): Fault =>
  pools(
    (pool) => pool,
    ({ [name]: _, ...rest }) => rest,
  );

const ignore = (): void => {};

export const FAULTS: Readonly<Record<string, readonly [string, Fault]>> = {
  "result-modes.default-row-plain-object": [
    "swaps two columns",
    queries(async (on, sql, params, options) => {
      const result = await on.query(sql, params, options);
      const rows = result.rows.map((row) => {
        if (Array.isArray(row)) return row;
        const [first, second] = Object.keys(row as object) as [string, string];
        const r = row as Record<string, unknown>;
        return second === undefined ? r : { ...r, [first]: r[second], [second]: r[first] };
      });
      return { ...result, rows };
    }),
  ],
  "result-modes.raw-cells": ["decodes the raw cells", queries((on, sql, params, options) => on.query(sql, params, options?.rows === "raw" ? { rows: "array" } : options))],
  "result-modes.cut-result-fails": ["gives an empty result for a lost one", queries((on, ...call) => on.query(...call).catch(() => ({ rows: [] })))],
  "parameters.bound-not-interpolated": [
    "writes the value into the SQL text",
    queries((on, sql, params = [], options) => on.query(params.reduce<string>((text, p, i) => text.replace(`$${i + 1}`, `'${String(p).replaceAll("'", "''")}'`), sql), [], options)),
  ],
  "errors.typed-and-no-server-text": ["keeps the server's text", failures((f) => ({ ...f, message: `${f.message}: column "okd_secret_value" does not exist` }))],
  "connection.single-socket": [
    "reconnects a held connection by itself",
    connections((conn, subject, target) => ({
      ...conn,
      query: (...call) => conn.query(...call).catch(async () => (await subject.open(target, { max: 1 })).query(...call)),
    })),
  ],
  "connection.message-size-bound": ["drops the size limit", without("maxMessageBytes")],
  "handle.release-generation": [
    "accepts a second release",
    connections((conn) => {
      let released = false;
      return { ...conn, release: (o) => (released ? undefined : ((released = true), conn.release(o))) };
    }),
  ],
  "handle.broken-never-reconnects": [
    "throws from release() on a lost connection",
    connections((conn) => {
      let lost = false;
      return {
        ...conn,
        query: (...call) => conn.query(...call).catch((e: unknown) => ((lost = true), Promise.reject(e))),
        release: (o) => {
          conn.release(o);
          if (lost) throw new Error("the connection is lost");
        },
      };
    }),
  ],
  "transaction.commit-and-rollback": ["reports a commit after a rollback", pools((pool) => ({ ...pool, transaction: (work, o) => pool.transaction!(work, o).catch(() => "committed") }))],
  "transaction.end-is-last": [
    "sends a late statement through the pool",
    pools((pool) => ({
      ...pool,
      transaction: (work, o) =>
        pool.transaction!(async (tx) => {
          let ended = false;
          try {
            return await work({ query: (...call) => (ended ? pool : tx).query(...call) });
          } finally {
            ended = true;
          }
        }, o),
    })),
  ],
  "transaction.status-from-server": [
    "guesses the status from the SQL text",
    connections((conn) => {
      let status = "idle";
      return {
        ...conn,
        query: (sql, ...rest) => {
          if (/\bbegin\b/i.test(sql)) status = "in-transaction";
          else if (/\b(commit|rollback)\b/i.test(sql) && !/insert or/i.test(sql)) status = "idle";
          return conn.query(sql, ...rest);
        },
        txStatus: () => status,
      };
    }),
  ],
  "transaction.ended-by-server": ["reports success for a transaction that was ended", pools((pool) => ({ ...pool, transaction: (work, o) => pool.transaction!(work, o).catch(() => "done") }))],
  "transaction.implicit-commit": ["reports an implicit commit as a rollback", failures((f) => ({ ...f, transactionState: "rolled-back" }))],
  "transaction.rollback-never-overtakes": ["commits at release", connections((conn) => ({ ...conn, release: (o) => (void conn.query("commit").catch(ignore), conn.release(o)) }))],
  "transaction.commit-outcome-unknown": ["says a lost COMMIT was not sent", failures((f) => ({ ...f, statementOutcome: "not-sent" }))],
  "transaction.resolve-outcome": ["answers that a committed transaction did not commit", pools((pool) => ({ ...pool, resolveOutcome: async () => "not-committed" }))],
  "release.reset-rolls-back": ["commits at release", connections((conn) => ({ ...conn, release: (o) => (void conn.query("commit").catch(ignore), conn.release(o)) }))],
  "release.pool-never-returns-open-transaction": [
    "keeps a pooled BEGIN for the calls that follow",
    pools((pool) => {
      let pinned: SubjectConnection | undefined;
      return {
        ...pool,
        query: async (sql, ...rest) => {
          if (/^begin/i.test(sql)) pinned = await pool.connect!();
          return (pinned ?? pool).query(sql, ...rest);
        },
      };
    }),
  ],
  "release.never-fails-the-committed": [
    "throws from release() when the reset cannot run",
    connections((conn) => ({
      ...conn,
      release: (o) => {
        conn.release(o);
        throw new Error("the reset failed");
      },
    })),
  ],
  "waiters.every-waiter-settles": ["never settles a call that fails in the queue", queries((on, ...call) => new Promise((resolve) => void on.query(...call).then(resolve, ignore)))],
  "waiters.default-acquire-deadline": [
    "waits without a deadline",
    pools(
      (pool) => pool,
      (o) => ({ queueTimeoutMs: false, ...o }),
    ),
  ],
  "pool.stats": ["does not count waiting calls", pools((pool) => ({ ...pool, stats: () => ({ ...pool.stats!(), waiting: 0 }) }))],
  "cancel.shared-signal-one-listener": [
    "adds a listener per call",
    queries((on, sql, params, options) => {
      const listener = (): void => {};
      options?.signal?.addEventListener("abort", listener);
      return on.query(sql, params, options).finally(() => options?.signal?.removeEventListener("abort", listener));
    }),
  ],
  "cancel.sole-statement-only": [
    "asks the server to cancel whatever is behind the target",
    connections(async (conn, _, target) => {
      const id = Number(((await conn.query("select pg_backend_pid() as id")).rows[0] as { id: number }).id);
      return {
        ...conn,
        cancel: async () => {
          const side: Monitor = await builtInMonitor(target);
          await side.run(`select pg_cancel_backend(${id})`);
          await side.close();
          return "canceled";
        },
      };
    }),
  ],
  "cancel.detach-typed-abort-error": ["says a detached statement was not sent", failures((f) => ({ ...f, statementOutcome: "not-sent" }))],
  "cancel.reports-real-outcome": ["always answers canceled", connections((conn) => ({ ...conn, cancel: async () => (await conn.cancel!(), "canceled") }))],
  "liveness.no-default-statement-timeout": [
    "sets a statement timeout of its own",
    (subject) => ({
      ...subject,
      open: async (at, o) => {
        const pool = await subject.open(at, o);
        const conn = await pool.connect!();
        await conn.query("set statement_timeout = 5000");
        await conn.release({ reset: "none" });
        return pool;
      },
    }),
  ],
  "liveness.connect-deadline": ["drops the connect timeout", without("connectTimeoutMs")],
  "liveness.ping-after-idle": ["drops the ping", without("pingAfterIdleMs")],
  "liveness.in-flight-suspect-check": ["drops the check of a silent statement", without("suspectAfterMs")],
  "liveness.kill-storm": [
    "loses one call in seven",
    pools((pool) => {
      let calls = 0;
      return { ...pool, query: (...call) => (++calls % 7 === 0 ? new Promise<Rows>(ignore) : pool.query(...call)) };
    }),
  ],
  "query.copy-refused": ["reports COPY as done", queries((on, sql, ...rest) => (/^copy/i.test(sql) ? Promise.resolve({ rows: [] }) : on.query(sql, ...rest)))],
};
