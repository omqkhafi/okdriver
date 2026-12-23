// Turso Database in process, through a connect function the caller gives (`@tursodatabase/database`).
// The binding's calls block the calling thread.
import { BatchFailure, type Effects, type ServiceCore, type ServiceEngine, type ServiceStatement, type ServiceTransaction } from "../../platform/contracts/index.ts";
import { changesSession, claims, column, serviceEngine } from "./shared.ts";
import { classify } from "./turso-errors.ts";

interface TursoStatement {
  safeIntegers(on: boolean): unknown;
  raw(on: boolean): unknown;
  columns(): { name: string; type: string | null }[];
  all(params: unknown[]): Promise<unknown[][]>;
  run(params: unknown[]): Promise<{ changes: number; lastInsertRowid: number | bigint }>;
}
/** The part of a `Database` of the binding the core uses. */
export interface TursoDatabase {
  readonly inTransaction: boolean;
  prepare(sql: string): Promise<TursoStatement> | TursoStatement;
  exec(sql: string): Promise<unknown>;
  batch(list: { sql: string; args: unknown[] }[], mode: "immediate"): Promise<{ rowsAffected: number; lastInsertRowid?: number | bigint | undefined }[]>;
  close(): Promise<void>;
}
export type TursoConnect = () => Promise<TursoDatabase>;

function core(connect: TursoConnect): ServiceCore {
  let db: TursoDatabase | undefined;
  const query = async ({ sql, params }: ServiceStatement) => {
    const statement = await db!.prepare(sql);
    statement.safeIntegers(true);
    statement.raw(true);
    const fields = statement.columns().map((c) => column(c.name, c.type));
    return { fields, rows: await statement.all([...params]) };
  };
  return {
    async open() {
      db = await connect();
      const { rows } = await query({ sql: "SELECT sqlite_version()", params: [] });
      return { version: String(rows[0]![0]), params: {} };
    },
    query,
    async run({ sql, params }): Promise<Effects> {
      const statement = await db!.prepare(sql);
      statement.safeIntegers(true);
      const info = await statement.run([...params]);
      return { affectedRows: Number(info.changes), lastInsertId: info.lastInsertRowid };
    },
    async batch(statements) {
      try {
        // Without a mode the binding's batch is not atomic (FS-23).
        const results = await db!.batch(statements.map((s) => ({ sql: s.sql, args: [...s.params] })), "immediate");
        return results.map((r) => ({ affectedRows: r.rowsAffected, lastInsertId: r.lastInsertRowid ?? null }));
      } catch (e) {
        throw new BatchFailure((e as { batchIndex?: number }).batchIndex, e);
      }
    },
    // A session holds its core alone, so the transaction needs no second connection.
    async openTransaction(): Promise<ServiceTransaction> {
      const own = db!;
      await own.exec("BEGIN IMMEDIATE");
      let ended = false;
      const end = async (sql: string): Promise<void> => {
        await own.exec(sql);
        ended = true;
      };
      return {
        // The binding says when a failure ended the transaction.
        get open() {
          return !ended && own.inTransaction;
        },
        query,
        commit: () => end("COMMIT"),
        rollback: () => end("ROLLBACK"),
      };
    },
    async close() {
      const own = db;
      db = undefined;
      await own?.close();
    },
  };
}

/** A call blocks, so nothing releases its caller early. */
export const tursoCapabilities = claims({ cancel: "none", int64: "bigint", interactiveTransactions: true, implicitCommitDetection: "partial" });

export function tursoEngine(connect: TursoConnect): ServiceEngine {
  // The binding runs the first statement of a string only, so the first words say what runs.
  return serviceEngine("turso", tursoCapabilities, () => core(connect), classify, { scope: "connection", changedBy: (sql) => changesSession(sql) });
}
