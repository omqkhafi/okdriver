import type { CallOptions, Param, Rows, Subject, SubjectConnection, SubjectPool, SubjectQueryable } from "../../src/verify/index.ts";
import { plainFailure } from "../failure.ts";

async function query(on: any, sql: string, params: readonly Param[] = [], options?: CallOptions): Promise<Rows> {
  const statement = on.unsafe(sql, [...params]);
  const result = await (options?.rows === "raw" ? statement.raw() : options?.rows === "array" ? statement.values() : statement);
  return { rows: [...result] };
}

const queryable = (on: unknown): SubjectQueryable => ({ query: (sql, params, options) => query(on, sql, params, options) });

export async function bunSql(): Promise<Subject> {
  return {
    driver: "Bun.sql",
    version: Bun.version,
    options: [{ option: "connectionTimeout", why: "set only where a check asks for a connect timeout" }],
    notOffered: {
      "reset-modes": "release() takes no reset mode",
      signal: "no AbortSignal option on a query",
      "tx-status": "no transaction status on a connection",
      cancel: "cancel() is on a query object, not a connection, and answers nothing",
      stats: "no pool counters",
      "resolve-outcome": "no lookup of a lost COMMIT",
      "queue-timeout": "no timeout for a queued query",
      "ping-after-idle": "no ping option",
      "max-message-bytes": "no bound on a server message",
      "suspect-check": "no check of a silent statement",
    },
    async open(target, options): Promise<SubjectPool> {
      const sql = new Bun.SQL({
        adapter: "postgres",
        hostname: target.host!,
        port: target.port!,
        username: target.user!,
        database: target.database!,
        max: options.max,
        ...(options.connectTimeoutMs === undefined ? {} : { connectionTimeout: options.connectTimeoutMs / 1000 }),
      });
      return {
        ...queryable(sql),
        async connect(): Promise<SubjectConnection> {
          const reserved = await sql.reserve();
          return { ...queryable(reserved), release: () => reserved.release() };
        },
        transaction: (work) => sql.begin(async (tx) => work(queryable(tx)) as any),
        close: () => sql.close(),
      };
    },
    failure: plainFailure,
  };
}
