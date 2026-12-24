// OKDriver as one more subject: its public entries, with no option of its own.
import { createPool as mariadbPool } from "../../src/entry/mariadb/index.ts";
import { createPool as mysqlPool } from "../../src/entry/mysql/index.ts";
import { createPool as postgresPool } from "../../src/entry/postgres/index.ts";
import { createPool as sqlitePool } from "../../src/entry/sqlite/index.ts";
import { CommitOutcomeUnknownError, DriverError, type Connection, type Pool, type Queryable } from "../../src/platform/contracts/index.ts";
import type { Engine, Subject, SubjectConnection, SubjectPool, SubjectQueryable } from "../../src/verify/index.ts";
import { plainFailure } from "../failure.ts";

const queryable = (on: Queryable): SubjectQueryable => ({ query: (sql, params, options) => on.query(sql, params, options) });

const held = (conn: Connection): SubjectConnection => ({
  ...queryable(conn),
  release: (options) => conn.release(options),
  txStatus: () => conn.txStatus,
  cancel: () => conn.cancel(),
});

const wrap = (pool: Pool): SubjectPool => ({
  ...queryable(pool),
  connect: async () => held(await pool.connect()),
  transaction: (work, options) => pool.transaction(async (tx) => work(queryable(tx)), options),
  stats: () => ({ ...pool.stats() }),
  resolveOutcome: (token) => pool.resolveOutcome(token as Parameters<Pool["resolveOutcome"]>[0]),
  close: () => pool.close(),
});

export function okdriver(engine: Engine, version: string): Subject {
  return {
    driver: "okdriver",
    version,
    options: [],
    notOffered:
      engine === "mysql" || engine === "mariadb"
        ? { parameters: "the MySQL family skeleton takes no parameters", "resolve-outcome": "there is no lookup on this engine yet" }
        : {},
    async open(target, { max, ...options }) {
      if (engine === "sqlite") return wrap(sqlitePool({ ...options, max, path: target.path! }));
      const create = engine === "postgres" ? postgresPool : engine === "mysql" ? mysqlPool : mariadbPool;
      return wrap(create({ ...options, max, endpoint: { host: target.host!, port: target.port! }, credentials: { user: target.user!, database: target.database! } }));
    },
    failure(error) {
      if (!(error instanceof DriverError)) return plainFailure(error);
      return {
        ...plainFailure(error),
        class: error.class,
        condition: error.condition,
        phase: error.phase,
        statementOutcome: error.statementOutcome,
        transactionState: error.transactionState,
        retry: error.retry,
        code: error.vendor?.code,
        token: error instanceof CommitOutcomeUnknownError ? error.token : undefined,
      };
    },
  };
}
