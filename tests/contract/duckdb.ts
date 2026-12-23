// ADR 060 decision 3: a fifth engine as a contract test, not support. A native library with columnar
// results behind `EmbeddedCore`. It is not under src/, not published, and imports the platform through
// its contracts only; `createEmbeddedPool` is the one composition call, as an entry project makes it.
import { DuckDBInstance, DuckDBTypeId, StatementType, type DuckDBConnection, type DuckDBResult } from "@duckdb/node-api";
import { NO_CAPABILITIES } from "../../src/platform/contracts/index.ts";
import type { CapabilitySet, EmbeddedCore, EmbeddedEngine, ErrorFields, Field, LoginFacts, Param, ResetMode, Result, RowMode, TxStatus } from "../../src/platform/contracts/index.ts";

class DuckDbCore implements EmbeddedCore {
  private instance!: Awaited<ReturnType<typeof DuckDBInstance.create>>;
  private connection!: DuckDBConnection;
  private status: TxStatus = "idle";

  async open(): Promise<LoginFacts> {
    this.instance = await DuckDBInstance.create(":memory:");
    this.connection = await this.instance.connect();
    const version = await this.connection.run("select version()");
    return { version: String((await version.fetchChunk())?.getColumnValues(0)[0]), params: {} };
  }

  async execute(sql: string, params: readonly Param[], mode: RowMode): Promise<Result> {
    let answer: DuckDBResult;
    try {
      answer = await this.connection.run(sql, params.length === 0 ? undefined : (params as never));
    } catch (e) {
      if (this.status !== "idle") await this.probe();
      throw e;
    }
    if (answer.statementType === StatementType.TRANSACTION) await this.probe();
    const changes = answer.statementType === StatementType.INSERT || answer.statementType === StatementType.UPDATE || answer.statementType === StatementType.DELETE;
    if (changes) return { fields: [], rows: [], affectedRows: answer.rowsChanged };
    const types = answer.columnTypes();
    const fields: Field[] = answer.columnNames().map((name, i) => ({ name, typeId: DuckDBTypeId[types[i]!.typeId]!, format: "binary", flags: 0 }));
    const rows: unknown[] = [];
    for (;;) {
      const chunk = await answer.fetchChunk();
      if (chunk === null || chunk.rowCount === 0) break;
      // The library's result is a set of column vectors; the rows are made here.
      const columns = fields.map((_, i) => chunk.getColumnValues(i));
      for (let r = 0; r < chunk.rowCount; r++) {
        const cells = columns.map((c) => (mode === "raw" && c[r] !== null ? String(c[r]) : (c[r] as unknown)));
        rows.push(mode === "object" ? Object.fromEntries(cells.map((v, i) => [fields[i]!.name, v])) : cells);
      }
    }
    return { fields, rows, affectedRows: null };
  }

  /** The library says whether a transaction is open: inside one the transaction id does not move. */
  private async probe(): Promise<void> {
    try {
      const id = async (): Promise<unknown> => (await (await this.connection.run("select txid_current()")).fetchChunk())?.getColumnValues(0)[0];
      this.status = (await id()) === (await id()) ? "in-transaction" : "idle";
    } catch {
      this.status = "failed";
    }
  }

  txStatus(): TxStatus {
    return this.status;
  }

  async reset(reset: ResetMode): Promise<void> {
    if (this.status !== "idle") {
      await this.connection.run("rollback");
      this.status = "idle";
    }
    if (reset === "none") return;
    this.connection.closeSync();
    this.connection = await this.instance.connect();
  }

  close(): void {
    this.connection.closeSync();
    this.instance.closeSync();
  }
}

export function duckdbEngine(): EmbeddedEngine {
  return {
    id: "duckdb",
    class: "embedded",
    contractVersion: "0.1.0",
    transactions: { begin: "BEGIN", commit: "COMMIT", rollback: "ROLLBACK" },
    newCore: () => new DuckDbCore(),
    capabilities: (): CapabilitySet => ({ ...NO_CAPABILITIES, cancel: "local-only", interactiveTransactions: true, rawCells: true, int64: "bigint", queryResult: "combined" }),
    pooler: () => null,
    mapError(raw, context): ErrorFields {
      const message = raw instanceof Error ? raw.message : "";
      const cls = message.startsWith("Parser Error") || message.startsWith("Binder Error") || message.startsWith("Catalog Error") ? "syntax" : message.startsWith("Constraint Error") ? "constraint" : "internal";
      return {
        class: cls,
        // The library gives no code, only English text: the class is read from it, the text is not kept.
        phase: context.phase,
        statementOutcome: "rejected-effects-possible",
        transactionState: context.tx === "idle" ? "none" : context.tx === "failed" ? "failed-open" : "open",
        retry: "never",
        redacted: true,
        message: `duckdb ${cls}`,
      };
    },
  };
}
