// Turso Database local, through @tursodatabase/database. The binding's calls block the calling thread.
import type { Effects, Rows, ServiceCore, ServiceError, ServiceFacts, ServiceTransaction, Statement, Value } from "../../contracts/service-core.ts";
import { failure, isServiceError } from "../platform/failure.ts";
import { closedError, throwIfAborted } from "./shared.ts";

interface TursoStatement {
  safeIntegers(on: boolean): unknown;
  raw(on: boolean): unknown;
  columns(): { name: string; type: string | null }[];
  all(params: unknown[]): Promise<unknown[][]>;
  run(params: unknown[]): Promise<{ changes: number; lastInsertRowid: number | bigint }>;
}
export interface TursoDatabase {
  prepare(sql: string): Promise<TursoStatement> | TursoStatement;
  exec(sql: string): Promise<unknown>;
  batch(list: { sql: string; args: unknown[] }[], mode: "immediate"): Promise<{ rowsAffected: number; lastInsertRowid?: number | bigint | undefined }[]>;
  close(): Promise<void>;
}

// SHIM (shims.json): the binding gives no SQLite code (`code` is "GenericFailure"), only English prose.
function mapError(e: unknown): ServiceError {
  if (isServiceError(e)) return e;
  const err = e as Error & { batchIndex?: number };
  const cls = / constraint failed/.test(err.message)
    ? "constraint"
    : /syntax error|no such /.test(err.message)
      ? "syntax"
      : /interrupted/.test(err.message)
        ? "timeout"
        : /locked|busy/.test(err.message)
          ? "resource"
          : "internal";
  return failure(cls, cls === "internal" ? "unknown" : "rejected", err.message, null, err.batchIndex ?? null);
}

export async function tursoCore(connect: () => Promise<TursoDatabase>, options: { statementTimeout: boolean }): Promise<ServiceCore> {
  let db: TursoDatabase | undefined;
  // A transaction takes its own connection, as a Hrana stream does: the core's calls stay outside it.
  const transactions = new Set<TursoDatabase>();
  const live = (signal: AbortSignal): TursoDatabase => {
    if (db === undefined) throw closedError();
    throwIfAborted(signal);
    return db;
  };
  const wrap = async <T>(f: () => Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      throw mapError(e);
    }
  };
  const queryOn = async (d: TursoDatabase, s: Statement): Promise<Rows> => {
    const st = await d.prepare(s.sql);
    st.safeIntegers(true);
    st.raw(true);
    const columns = st.columns().map((c) => ({ name: c.name, reportedType: c.type }));
    return { columns, rows: (await st.all([...s.params])) as Value[][] };
  };
  const runOn = async (d: TursoDatabase, s: Statement): Promise<Effects> => {
    const st = await d.prepare(s.sql);
    st.safeIntegers(true);
    const info = await st.run([...s.params]);
    return { affectedRows: Number(info.changes), lastInsertId: info.lastInsertRowid };
  };
  const call = <T>(signal: AbortSignal, f: (d: TursoDatabase) => Promise<T>): Promise<T> => wrap(() => f(live(signal)));
  return {
    async open(signal): Promise<ServiceFacts> {
      throwIfAborted(signal);
      db = await wrap(connect);
      const version = (await queryOn(db, { sql: "SELECT sqlite_version()", params: [] })).rows[0]![0];
      return {
        version: String(version),
        capabilities: {
          interactiveTransactions: true,
          atomicBatch: true,
          cancel: options.statementTimeout ? "timeout-only" : "none",
          abortReleasesCaller: false,
          int64: "exact",
        },
      };
    },
    query: (s, signal) => call(signal, (d) => queryOn(d, s)),
    run: (s, signal) => call(signal, (d) => runOn(d, s)),
    // Without a mode the binding's batch is not atomic.
    batch: (list, signal) =>
      call(signal, async (d) =>
        (await d.batch(list.map((s) => ({ sql: s.sql, args: [...s.params] })), "immediate")).map((r) => ({ affectedRows: r.rowsAffected, lastInsertId: r.lastInsertRowid ?? null })),
      ),
    async openTransaction(signal): Promise<ServiceTransaction> {
      live(signal);
      const own = await wrap(connect);
      try {
        await wrap(() => own.exec("BEGIN IMMEDIATE"));
      } catch (e) {
        await own.close();
        throw e;
      }
      transactions.add(own);
      const inside = async <T>(sig: AbortSignal, f: (d: TursoDatabase) => Promise<T>): Promise<T> => {
        if (!transactions.has(own)) throw failure("connection", "not-sent", "the transaction has ended");
        live(sig);
        return wrap(() => f(own));
      };
      const end = (sql: string) => async (sig: AbortSignal) => {
        await inside(sig, (d) => d.exec(sql));
        transactions.delete(own);
        await own.close();
      };
      return {
        query: (s, sig) => inside(sig, (d) => queryOn(d, s)),
        run: (s, sig) => inside(sig, (d) => runOn(d, s)),
        commit: end("COMMIT"),
        rollback: end("ROLLBACK"),
      };
    },
    async close() {
      const d = db;
      db = undefined;
      if (d === undefined) return;
      for (const own of transactions) {
        await own.exec("ROLLBACK");
        await own.close();
      }
      transactions.clear();
      await d.close();
    },
  };
}
