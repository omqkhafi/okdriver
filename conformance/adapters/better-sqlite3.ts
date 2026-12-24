// One Database is one connection: no pool and no checkout. Its transaction() takes a synchronous
// function and has no handle of its own: the statements of the callback run on the database.
import Database from "better-sqlite3";
import type { CallOptions, Param, Rows, Subject, SubjectPool, SubjectQueryable } from "../../src/verify/index.ts";
import { installed, plainFailure } from "../failure.ts";

function execute(db: any, sql: string, params: readonly Param[] = [], options?: CallOptions): Rows {
  const statement = db.prepare(sql);
  if (!statement.reader) {
    statement.run(...params);
    return { rows: [] };
  }
  if (options?.rows !== undefined) statement.raw(true);
  return { rows: statement.all(...params), fields: statement.columns().map((c: { name: string; type: string | null }) => ({ name: c.name, typeId: c.type })) };
}

const queryable = (db: unknown): SubjectQueryable => ({
  // Runs before the promise is made, as the callback of transaction() needs.
  query(sql, params, options) {
    try {
      return Promise.resolve(execute(db, sql, params, options));
    } catch (error) {
      return Promise.reject(error);
    }
  },
});

export async function betterSqlite3(): Promise<Subject> {
  return {
    driver: "better-sqlite3",
    version: await installed("better-sqlite3"),
    options: [{ option: "raw(true)", why: "set only where a check asks for rows by position" }],
    transactionCallback: "sync",
    notOffered: {
      pool: "one Database is one connection",
      "held-connection": "one Database is one connection; nothing is checked out",
      "transaction-handle": "the callback of transaction() has no handle; its statements run on the database",
      "raw-rows": "no mode that returns the engine's text",
      signal: "the driver is synchronous",
      cancel: "no cancel() on a connection",
      stats: "no pool",
      "resolve-outcome": "no lookup of a lost COMMIT",
    },
    async open(target): Promise<SubjectPool> {
      const db = new Database(target.path!);
      return {
        ...queryable(db),
        transaction: async (work) => db.transaction(() => work(queryable(db)))(),
        close: () => void db.close(),
      };
    },
    failure: plainFailure,
  };
}
