import postgres from "postgres";
import type { CallOptions, Param, Rows, Subject, SubjectConnection, SubjectPool, SubjectQueryable } from "../../src/verify/index.ts";
import { installed, plainFailure } from "../failure.ts";

async function query(on: any, sql: string, params: readonly Param[] = [], options?: CallOptions): Promise<Rows> {
  const statement = on.unsafe(sql, [...params]);
  const result = await (options?.rows === "raw" ? statement.raw() : options?.rows === "array" ? statement.values() : statement);
  return { rows: [...result], fields: result.columns?.map((c: { name: string; type: number }) => ({ name: c.name, typeId: c.type })) };
}

const queryable = (on: unknown): SubjectQueryable => ({ query: (sql, params, options) => query(on, sql, params, options) });

export async function postgresJs(): Promise<Subject> {
  return {
    driver: "postgres.js",
    version: await installed("postgres"),
    options: [
      { option: "onnotice", why: "drops server notices, which would otherwise be printed" },
      { option: "connect_timeout", why: "set only where a check asks for a connect timeout" },
    ],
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
      const sql = postgres({
        host: target.host!,
        port: target.port!,
        user: target.user!,
        database: target.database!,
        max: options.max,
        onnotice: () => {},
        ...(options.connectTimeoutMs === undefined ? {} : { connect_timeout: options.connectTimeoutMs / 1000 }),
      });
      return {
        ...queryable(sql),
        async connect(): Promise<SubjectConnection> {
          const reserved = await sql.reserve();
          return { ...queryable(reserved), release: () => reserved.release() };
        },
        transaction: (work) => sql.begin(async (tx) => work(queryable(tx)) as any),
        close: () => sql.end(),
      };
    },
    failure: plainFailure,
  };
}
