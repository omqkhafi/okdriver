// D1 through the Workers binding. The HTTP API is not implemented (no account).
import type { Effects, Rows, ServiceCore, ServiceFacts, Statement, Value } from "../../contracts/service-core.ts";
import { checkedNumber, closedError, fromMessage, releaseOnAbort, safeParam, throwIfAborted } from "./shared.ts";

interface D1Meta { changes: number; last_row_id: number }
export interface D1Prepared {
  bind(...values: unknown[]): D1Prepared;
  raw(options: { columnNames: true }): Promise<unknown[][]>;
  run(): Promise<{ meta: D1Meta }>;
}
export interface D1Binding {
  prepare(sql: string): D1Prepared;
  batch(statements: D1Prepared[]): Promise<{ meta: D1Meta }[]>;
}

const cell = (v: unknown): Value => (Array.isArray(v) ? Uint8Array.from(v) : typeof v === "number" ? checkedNumber(v) : (v as Value));
const effects = (m: D1Meta): Effects => ({ affectedRows: m.changes, lastInsertId: m.last_row_id });

export function d1Core(db: D1Binding): ServiceCore {
  let closed = false;
  const prepared = (s: Statement) => {
    const p = db.prepare(s.sql);
    return s.params.length === 0 ? p : p.bind(...s.params.map(safeParam));
  };
  async function call<T>(signal: AbortSignal, f: () => Promise<T>): Promise<T> {
    if (closed) throw closedError();
    throwIfAborted(signal);
    try {
      return await releaseOnAbort(f(), signal);
    } catch (e) {
      throw fromMessage(e);
    }
  }
  return {
    async open(signal): Promise<ServiceFacts> {
      // sqlite_version() is not authorized on D1, so there is no version to state.
      await call(signal, () => db.prepare("SELECT 1").run());
      return {
        version: null,
        capabilities: { interactiveTransactions: false, atomicBatch: true, cancel: "none", abortReleasesCaller: true, int64: "checked-number" },
      };
    },
    // raw() keeps duplicate column names; all() and run() return objects and lose them, and only they carry meta.
    query: (s, signal): Promise<Rows> =>
      call(signal, async () => {
        const [names = [], ...rows] = await prepared(s).raw({ columnNames: true });
        return { columns: names.map((n) => ({ name: String(n), reportedType: null })), rows: rows.map((r) => r.map(cell)) };
      }),
    run: (s, signal) => call(signal, async () => effects((await prepared(s).run()).meta)),
    batch: (list, signal) => call(signal, async () => (await db.batch(list.map(prepared))).map((r) => effects(r.meta))),
    async close() {
      closed = true;
    },
  };
}
