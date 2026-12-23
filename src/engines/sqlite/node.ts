import { DatabaseSync } from "node:sqlite";
import { Refusal, type Binding } from "./binding.ts";

export function open(path: string): Binding {
  const db = new DatabaseSync(path);
  return {
    execute(sql, params) {
      const statement = db.prepare(sql);
      statement.setReadBigInts(true);
      const columns = statement.columns();
      if (columns.length === 0) return { names: [], declared: [], rows: null, changes: Number(statement.run(...(params as never[])).changes) };
      const names = columns.map((c) => c.name);
      const arrays = (statement as { setReturnArrays?: (on: boolean) => void }).setReturnArrays;
      let rows: unknown[][];
      if (arrays !== undefined) {
        arrays.call(statement, true);
        rows = statement.all(...(params as never[])) as unknown as unknown[][];
      } else {
        // Objects keyed by name lose a duplicate column: refuse rather than answer wrongly.
        if (new Set(names).size !== names.length) throw new Refusal("this Node version cannot return duplicate column names");
        rows = (statement.all(...(params as never[])) as Record<string, unknown>[]).map((r) => names.map((n) => r[n]));
      }
      return { names, declared: columns.map((c) => c.type), rows, changes: null };
    },
    inTransaction: () => db.isTransaction,
    close: () => db.close(),
  };
}
