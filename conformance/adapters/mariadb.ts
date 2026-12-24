import mariadb from "mariadb";
import type { CallOptions, Param, Rows, Subject, SubjectConnection, SubjectPool } from "../../src/verify/index.ts";
import { installed, plainFailure } from "../failure.ts";

async function query(on: any, sql: string, params: readonly Param[] = [], options?: CallOptions): Promise<Rows> {
  const config = {
    sql,
    ...(options?.rows === undefined ? {} : { rowsAsArray: true }),
    ...(options?.rows === "raw" ? { typeCast: (column: { buffer(): unknown }) => column.buffer() } : {}),
  };
  const result = await on.query(config, params.length === 0 ? undefined : [...params]);
  const meta = result?.meta;
  return {
    rows: Array.isArray(result) ? [...result] : [result],
    fields: meta?.map((f: { name(): string; type: string; columnType?: number }) => ({ name: f.name(), typeId: f.columnType ?? f.type })),
  };
}

export async function mariadbConnector(): Promise<Subject> {
  return {
    driver: "mariadb (Connector/Node.js)",
    version: await installed("mariadb"),
    options: [
      { option: "rowsAsArray", why: "set only where a check asks for rows by position or raw cells" },
      { option: "typeCast", why: "returns the server's bytes, set only where a check asks for raw cells" },
      { option: "connectTimeout, initializationTimeout, acquireTimeout", why: "set only where a check asks for a connect or queue timeout" },
      { option: "logger.error", why: "drops the pool's printed warnings" },
    ],
    notOffered: {
      "reset-modes": "release() takes no reset mode",
      transaction: "no callback transaction; a caller calls beginTransaction and commit",
      "transaction-handle": "no callback transaction",
      signal: "no AbortSignal option on a query",
      "tx-status": "no public transaction status",
      cancel: "no cancel() on a connection",
      "resolve-outcome": "no lookup of a lost COMMIT",
      "ping-after-idle": "the pool validates by its own minDelayValidation, not a ping deadline",
      "max-message-bytes": "no bound on a server message",
      "suspect-check": "no check of a silent statement",
    },
    async open(target, options): Promise<SubjectPool> {
      const pool = mariadb.createPool({
        host: target.host!,
        port: target.port!,
        user: target.user!,
        database: target.database!,
        connectionLimit: options.max,
        logger: { error: () => {} },
        ...(options.connectTimeoutMs === undefined ? {} : { connectTimeout: options.connectTimeoutMs, initializationTimeout: options.connectTimeoutMs, acquireTimeout: options.connectTimeoutMs }),
        ...(typeof options.queueTimeoutMs === "number" ? { acquireTimeout: options.queueTimeoutMs } : {}),
      });
      pool.on("error", () => {});
      return {
        query: (sql, params, o) => query(pool, sql, params, o),
        async connect(): Promise<SubjectConnection> {
          const conn = await pool.getConnection();
          conn.on("error", () => {});
          return { query: (sql, params, o) => query(conn, sql, params, o), release: () => conn.release() };
        },
        stats: () => ({ size: pool.totalConnections(), idle: pool.idleConnections(), busy: pool.activeConnections(), waiting: pool.taskQueueSize() }),
        close: () => pool.end(),
      };
    },
    failure: plainFailure,
  };
}
