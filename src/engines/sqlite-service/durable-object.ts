// SQLite storage of a Durable Object: `ctx.storage`, inside the object. Synchronous calls in process.
import { BatchFailure, type Effects, type ServiceCore, type ServiceEngine, type ServiceStatement } from "../../platform/contracts/index.ts";
import { classify, sharedState } from "./cloudflare.ts";
import { claims, column, serviceEngine } from "./shared.ts";

export interface SqlCursor {
  readonly columnNames: string[];
  raw(): Iterable<unknown[]>;
  toArray(): Record<string, unknown>[];
}
/** The part of a `DurableObjectStorage` the core uses. */
export interface DurableStorage {
  readonly sql: { exec(sql: string, ...params: unknown[]): SqlCursor };
  transactionSync<T>(work: () => T): T;
}

const cell = (v: unknown): unknown => (v instanceof ArrayBuffer ? new Uint8Array(v) : v);

function core(storage: DurableStorage): ServiceCore {
  const exec = ({ sql, params }: ServiceStatement): SqlCursor => storage.sql.exec(sql, ...params);
  const one = (sql: string): Record<string, unknown> => storage.sql.exec(sql).toArray()[0]!;
  // `rowsWritten` counts index writes and `changes()` keeps its value across DDL. `total_changes()`
  // says whether this statement changed anything; if it did, `changes()` is its own count (FS-23).
  const runNow = (statement: ServiceStatement): Effects => {
    const before = one("SELECT total_changes() AS n").n;
    exec(statement).toArray();
    const after = one("SELECT total_changes() AS n, changes() AS c, last_insert_rowid() AS r");
    return { affectedRows: after.n === before ? 0 : Number(after.c), lastInsertId: after.r as number };
  };
  return {
    async open() {
      one("SELECT 1");
      return { version: "unknown", params: {} };
    },
    async query(statement) {
      const cursor = exec(statement);
      const rows = [...cursor.raw()].map((r) => r.map(cell));
      return { fields: cursor.columnNames.map((n) => column(n, null)), rows };
    },
    run: async (statement) => runNow(statement),
    async batch(statements) {
      let index = 0;
      try {
        return storage.transactionSync(() => statements.map((s, i) => ((index = i), runNow(s))));
      } catch (e) {
        throw new BatchFailure(index, e);
      }
    },
    async close() {},
  };
}

/** A call blocks the object, so nothing releases its caller early; `BEGIN` is refused. */
export const durableObjectCapabilities = claims({ cancel: "none", int64: "checked-number" });

export function durableObjectEngine(storage: DurableStorage): ServiceEngine {
  return serviceEngine("durable-objects", durableObjectCapabilities, () => core(storage), classify, sharedState);
}
