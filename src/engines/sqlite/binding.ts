// What a binding module gives the engine. One module per binding, loaded by a literal dynamic import so
// that a runtime never loads another runtime's module (ADR 046 decision 2).
export interface Executed {
  readonly names: readonly string[];
  /** Declared column types, null for an expression. */
  readonly declared: readonly (string | null)[];
  /** Null for a statement with no result columns. Integers are bigint. */
  readonly rows: unknown[][] | null;
  readonly changes: number | null;
}

/** A refusal the driver words itself. Only its message is copied into an error. */
export class Refusal extends RangeError {}

export interface Binding {
  execute(sql: string, params: readonly unknown[]): Executed;
  inTransaction(): boolean;
  close(): void;
}
