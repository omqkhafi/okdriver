import { Database } from "bun:sqlite";
import type { Binding } from "./binding.ts";

export function open(path: string): Binding {
  const db = new Database(path, { safeIntegers: true, create: true, readwrite: true });
  return {
    execute(sql, params) {
      const statement = db.query(sql);
      const names = statement.columnNames;
      if (names.length === 0) return { names, declared: [], rows: null, changes: Number(statement.run(...(params as never[])).changes) };
      const rows = statement.values(...(params as never[])) as unknown[][];
      return { names, declared: statement.declaredTypes, rows, changes: null };
    },
    inTransaction: () => db.inTransaction,
    // `close(true)`: a plain close leaves the file open while statements live (ADR 046 decision 8).
    close: () => db.close(true),
  };
}
