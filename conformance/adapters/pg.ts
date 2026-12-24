import pg from "pg";
import type { CallOptions, Param, Rows, Subject, SubjectConnection, SubjectPool } from "../../src/verify/index.ts";
import { installed, plainFailure } from "../failure.ts";

const STATUS: Readonly<Record<string, string>> = { I: "idle", T: "in-transaction", E: "failed" };
const asText = { getTypeParser: () => (value: unknown) => value };
const ignore = (): void => {};

async function query(on: pg.Pool | pg.PoolClient, sql: string, params?: readonly Param[], options?: CallOptions): Promise<Rows> {
  const result = await (on.query as (config: object) => Promise<{ rows: unknown[]; fields: { name: string; dataTypeID: number; format: string }[] }>).call(on, {
    text: sql,
    ...(params === undefined || params.length === 0 ? {} : { values: [...params] }),
    ...(options?.rows === undefined ? {} : { rowMode: "array" }),
    ...(options?.rows === "raw" ? { types: asText } : {}),
  });
  return { rows: result.rows, fields: result.fields?.map((f) => ({ name: f.name, typeId: f.dataTypeID, format: f.format })) };
}

export async function nodePostgres(): Promise<Subject> {
  return {
    driver: "pg",
    version: await installed("pg"),
    options: [
      { option: "connectionTimeoutMillis", why: "set only where a check asks for a connect or queue timeout; it is pg's one option for both" },
      { option: "rowMode: 'array'", why: "set only where a check asks for rows by position" },
      { option: "types.getTypeParser", why: "returns the server's text, set only where a check asks for raw cells" },
      { option: "on('error')", why: "a listener on the pool and on each client; without one an idle error ends the process" },
    ],
    notOffered: {
      "reset-modes": "release() takes no reset mode",
      transaction: "no callback transaction; a caller writes BEGIN and COMMIT",
      "transaction-handle": "no callback transaction",
      signal: "no AbortSignal option on a query",
      cancel: "no cancel() on a connection",
      "resolve-outcome": "no lookup of a lost COMMIT",
      "ping-after-idle": "no ping option",
      "max-message-bytes": "no bound on a server message",
      "suspect-check": "no check of a silent statement",
    },
    async open(target, options): Promise<SubjectPool> {
      const timeout = options.connectTimeoutMs ?? (typeof options.queueTimeoutMs === "number" ? options.queueTimeoutMs : undefined);
      const pool = new pg.Pool({ host: target.host, port: target.port, user: target.user, database: target.database, max: options.max, ...(timeout === undefined ? {} : { connectionTimeoutMillis: timeout }) });
      pool.on("error", ignore);
      pool.on("connect", (client) => void client.on("error", ignore));
      return {
        query: (sql, params, o) => query(pool, sql, params, o),
        async connect(): Promise<SubjectConnection> {
          const client = await pool.connect();
          return {
            query: (sql, params, o) => query(client, sql, params, o),
            release: () => client.release(),
            txStatus: () => STATUS[String((client as unknown as { getTransactionStatus(): string }).getTransactionStatus())] ?? "unknown",
          };
        },
        stats: () => ({ size: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }),
        close: () => pool.end(),
      };
    },
    failure: plainFailure,
  };
}
