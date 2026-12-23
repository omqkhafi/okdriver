// D1 through the Workers binding. The HTTP API is not implemented (ADR 046, note of ADR 071).
import { BatchFailure, type Effects, type ServiceCore, type ServiceEngine, type ServiceStatement } from "../../platform/contracts/index.ts";
import { classify, sharedState } from "./cloudflare.ts";
import { claims, column, serviceEngine } from "./shared.ts";

interface D1Meta {
  readonly changes: number;
  readonly last_row_id: number;
}
export interface D1Prepared {
  bind(...values: unknown[]): D1Prepared;
  raw(options: { columnNames: true }): Promise<unknown[][]>;
  run(): Promise<{ meta: D1Meta }>;
}
/** The part of a `D1Database` binding the core uses. */
export interface D1Binding {
  prepare(sql: string): D1Prepared;
  batch(statements: D1Prepared[]): Promise<{ meta: D1Meta }[]>;
}

/** A blob arrives as an array of bytes. */
const cell = (v: unknown): unknown => (Array.isArray(v) ? Uint8Array.from(v as number[]) : v);
const effects = ({ meta }: { meta: D1Meta }): Effects => ({ affectedRows: meta.changes, lastInsertId: meta.last_row_id });

function core(db: D1Binding): ServiceCore {
  const prepared = ({ sql, params }: ServiceStatement): D1Prepared => {
    const p = db.prepare(sql);
    return params.length === 0 ? p : p.bind(...params);
  };
  return {
    async open() {
      // `sqlite_version()` is not authorized on D1, so there is no version to state.
      await db.prepare("SELECT 1").run();
      return { version: "unknown", params: {} };
    },
    // `raw()` keeps duplicate column names and carries no `meta`; `run()` carries `meta` and no rows.
    // That is why rows and effects are two calls (FS-23).
    async query(statement) {
      const [names = [], ...rows] = await prepared(statement).raw({ columnNames: true });
      return { fields: names.map((n) => column(String(n), null)), rows: rows.map((r) => r.map(cell)) };
    },
    run: async (statement) => effects(await prepared(statement).run()),
    async batch(statements) {
      try {
        return (await db.batch(statements.map(prepared))).map(effects);
      } catch (e) {
        // D1 does not name the statement.
        throw new BatchFailure(undefined, e);
      }
    },
    async close() {},
  };
}

/** A running call releases its caller and may still apply; `BEGIN` is refused by D1. */
export const d1Capabilities = claims({ cancel: "local-only", int64: "checked-number" });

export function d1Engine(db: D1Binding): ServiceEngine {
  return serviceEngine("d1", d1Capabilities, () => core(db), classify, sharedState);
}
