import mysql from "mysql2/promise";
import type { CallOptions, Param, Rows, Subject, SubjectConnection, SubjectPool } from "../../src/verify/index.ts";
import { installed, plainFailure } from "../failure.ts";

const ignore = (): void => {};

async function query(on: any, sql: string, params: readonly Param[] = [], options?: CallOptions): Promise<Rows> {
  const config = {
    sql,
    ...(options?.rows === undefined ? {} : { rowsAsArray: true }),
    ...(options?.rows === "raw" ? { typeCast: (field: { buffer(): unknown }) => field.buffer() } : {}),
  };
  const [rows, fields] = params.length === 0 ? await on.query(config) : await on.execute(config, [...params]);
  return {
    rows: Array.isArray(rows) ? rows : [rows],
    fields: fields?.map((f: { name: string; columnType?: number; type?: number }) => ({ name: f.name, typeId: f.columnType ?? f.type })),
  };
}

export async function mysql2(): Promise<Subject> {
  return {
    driver: "mysql2",
    version: await installed("mysql2"),
    options: [
      { option: "rowsAsArray", why: "set only where a check asks for rows by position or raw cells" },
      { option: "typeCast", why: "returns the server's bytes, set only where a check asks for raw cells" },
      { option: "connectTimeout", why: "set only where a check asks for a connect timeout" },
      { option: "on('error')", why: "a listener on each connection; without one a lost connection can end the process" },
    ],
    notOffered: {
      "reset-modes": "release() takes no reset mode",
      transaction: "no callback transaction; a caller calls beginTransaction and commit",
      "transaction-handle": "no callback transaction",
      signal: "no AbortSignal option on a query",
      "tx-status": "no transaction status on a connection",
      cancel: "no cancel() on a connection",
      stats: "no public pool counters",
      "resolve-outcome": "no lookup of a lost COMMIT",
      "queue-timeout": "no timeout for a queued query",
      "ping-after-idle": "no ping option",
      "max-message-bytes": "no bound on a server message",
      "suspect-check": "no check of a silent statement",
    },
    async open(target, options): Promise<SubjectPool> {
      const pool = mysql.createPool({
        host: target.host!,
        port: target.port!,
        user: target.user!,
        database: target.database!,
        connectionLimit: options.max,
        ...(options.connectTimeoutMs === undefined ? {} : { connectTimeout: options.connectTimeoutMs }),
      });
      (pool as any).pool.on("connection", (connection: { on(event: string, listener: () => void): void }) => connection.on("error", ignore));
      return {
        query: (sql, params, o) => query(pool, sql, params, o),
        async connect(): Promise<SubjectConnection> {
          const conn = await pool.getConnection();
          return { query: (sql, params, o) => query(conn, sql, params, o), release: () => conn.release() };
        },
        close: () => pool.end(),
      };
    },
    failure: plainFailure,
  };
}
