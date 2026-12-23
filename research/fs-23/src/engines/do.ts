// Durable Objects SQLite: ctx.storage.sql, inside the object. Synchronous in-process calls.
import type { Effects, Rows, ServiceCore, ServiceFacts, Statement, Value } from "../../contracts/service-core.ts";
import { checkedNumber, closedError, fromMessage, safeParam, throwIfAborted } from "./shared.ts";

interface Cursor {
  columnNames: string[];
  raw(): Iterable<unknown[]>;
  toArray(): Record<string, unknown>[];
}
export interface DoStorage {
  sql: { exec(sql: string, ...params: unknown[]): Cursor };
  transactionSync<T>(f: () => T): T;
}

const cell = (v: unknown): Value => (v instanceof ArrayBuffer ? new Uint8Array(v) : typeof v === "number" ? checkedNumber(v) : (v as Value));

export function doCore(storage: DoStorage): ServiceCore {
  let closed = false;
  const exec = (s: Statement) => storage.sql.exec(s.sql, ...s.params.map(safeParam));
  const one = (sql: string) => storage.sql.exec(sql).toArray()[0]!;
  // rowsWritten counts index writes and changes() keeps its value across DDL. total_changes() says whether
  // this statement changed anything; if it did, changes() is its own count.
  const runNow = (s: Statement): Effects => {
    const before = one("SELECT total_changes() AS n").n;
    exec(s).toArray();
    const after = one("SELECT total_changes() AS n, changes() AS c, last_insert_rowid() AS r");
    return { affectedRows: after.n === before ? 0 : Number(after.c), lastInsertId: checkedNumber(Number(after.r)) };
  };
  async function call<T>(signal: AbortSignal, f: () => T): Promise<T> {
    if (closed) throw closedError();
    throwIfAborted(signal);
    try {
      return f();
    } catch (e) {
      throw fromMessage(e);
    }
  }
  return {
    async open(signal): Promise<ServiceFacts> {
      await call(signal, () => one("SELECT 1"));
      return {
        version: null,
        capabilities: { interactiveTransactions: false, atomicBatch: true, cancel: "none", abortReleasesCaller: false, int64: "checked-number" },
      };
    },
    query: (s, signal): Promise<Rows> =>
      call(signal, () => {
        const c = exec(s);
        const rows = [...c.raw()].map((r) => r.map(cell));
        return { columns: c.columnNames.map((name) => ({ name, reportedType: null })), rows };
      }),
    run: (s, signal) => call(signal, () => runNow(s)),
    batch: (list, signal) =>
      call(signal, () => {
        let index = 0;
        try {
          return storage.transactionSync(() => list.map((s, i) => ((index = i), runNow(s))));
        } catch (e) {
          throw fromMessage(e, index);
        }
      }),
    async close() {
      closed = true;
    },
  };
}
