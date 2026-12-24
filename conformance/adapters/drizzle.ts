// Drizzle's own PostgreSQL driver (`drizzle-orm/postgres`), not Drizzle over another one. The subject is
// the driver the release ships, reached through the public `db.$client`; the query builder is not tested.
import { drizzle } from "drizzle-orm/postgres";
import type { CallOptions, Param, Rows, Subject, SubjectConnection, SubjectPool, SubjectQueryable } from "../../src/verify/index.ts";
import { installed, plainFailure } from "../failure.ts";

async function query(on: any, sql: string, params: readonly Param[] = [], options?: CallOptions): Promise<Rows> {
  const settings = {
    ...(options?.rows === undefined ? {} : { mode: options.rows === "raw" ? "buffer" : "array" }),
    ...(options?.signal === undefined ? {} : { signal: options.signal }),
  };
  const result = await on.query(sql, [...params], settings);
  return { rows: result.rows, fields: result.columns?.map((name: string) => ({ name })) };
}

const queryable = (on: unknown): SubjectQueryable => ({ query: (sql, params, options) => query(on, sql, params, options) });
const STATUS: Readonly<Record<string, string>> = { I: "idle", T: "in-transaction", E: "failed" };

export async function drizzlePostgres(): Promise<Subject> {
  return {
    driver: "drizzle-orm/postgres",
    version: await installed("drizzle-orm"),
    options: [
      { option: "mode", why: "'array' or 'buffer', set only where a check asks for rows by position or raw cells" },
      { option: "acquireTimeoutMillis, connectTimeout", why: "set only where a check asks for a queue or connect timeout" },
    ],
    notOffered: {
      "reset-modes": "release() takes no reset mode",
      cancel: "a query is canceled by its AbortSignal; no cancel() on a connection",
      "resolve-outcome": "no lookup of a lost COMMIT",
      "ping-after-idle": "no ping option",
      "max-message-bytes": "no bound on a server message",
      "suspect-check": "no check of a silent statement",
    },
    async open(target, options): Promise<SubjectPool> {
      const db = drizzle({
        connection: {
          host: target.host!,
          port: target.port!,
          user: target.user!,
          database: target.database!,
          max: options.max,
          ...(options.connectTimeoutMs === undefined ? {} : { connectTimeout: options.connectTimeoutMs }),
          ...(typeof options.queueTimeoutMs === "number" ? { acquireTimeoutMillis: options.queueTimeoutMs } : {}),
        },
      });
      const pool = db.$client as any;
      return {
        ...queryable(pool),
        async connect(): Promise<SubjectConnection> {
          const { client, release } = await pool.connect();
          return { ...queryable(client), release: () => release(), txStatus: () => STATUS[client.txStatus] ?? "unknown" };
        },
        transaction: (work) => pool.begin(async (tx: unknown) => work(queryable(tx))),
        stats: () => ({ size: pool.size, idle: pool.idleCount, waiting: pool.waiting }),
        close: () => pool.end(),
      };
    },
    failure: plainFailure,
  };
}
