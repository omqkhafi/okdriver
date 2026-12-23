// ServiceCore v0 (ADR 071, FS-23): what an engine of the service class gives the platform. The core
// owns its transport, its authentication and its transaction statements: no transport, handshake or
// BEGIN text crosses this file. Rows and effects are two calls, and a batch returns effects only.
import type { Pool, QueryOptions } from "./connection.ts";
import type { EngineDescriptor, LoginFacts, SealedCredentials } from "./engine.ts";
import { DriverError, type ErrorFields } from "./errors.ts";
import type { Field, Param } from "./values.ts";

export interface ServiceStatement {
  readonly sql: string;
  /** Positional. Already checked by the platform: primitives, bytes and null only. */
  readonly params: readonly Param[];
}

/** Cells are what the target gave: the platform shapes rows and refuses an integer it cannot hold. */
export interface ServiceRows {
  readonly fields: readonly Field[];
  readonly rows: readonly (readonly unknown[])[];
}

export interface Effects {
  /** Rows changed by the statement; null when the service does not say. */
  readonly affectedRows: number | null;
  /** The last inserted rowid. Meaningful only after a statement that inserted. */
  readonly lastInsertId: bigint | number | null;
}

/**
 * An interactive transaction as an object. No `run` in v0: the driver's surface has no count inside a
 * transaction yet.
 */
export interface ServiceTransaction {
  /** False once the transaction is over, also when the service ended it on its own. */
  readonly open: boolean;
  query(statement: ServiceStatement, signal: AbortSignal): Promise<ServiceRows>;
  commit(signal: AbortSignal): Promise<void>;
  rollback(signal: AbortSignal): Promise<void>;
}

/** How a `batch` rejection names the statement. `index` is absent where the service does not say. */
export class BatchFailure {
  constructor(
    readonly index: number | undefined,
    readonly raw: unknown,
  ) {}
}

/**
 * One core per pooled session, used by one call at a time. A method rejects with what the engine's
 * `mapError` reads. `signal` aborts when the session closes; a caller's abort never reaches the core,
 * so nothing here may be taken as a cancel that the service confirmed.
 */
export interface ServiceCore {
  open(signal: AbortSignal): Promise<LoginFacts>;
  query(statement: ServiceStatement, signal: AbortSignal): Promise<ServiceRows>;
  run(statement: ServiceStatement, signal: AbortSignal): Promise<Effects>;
  /** All statements apply or none does. */
  batch(statements: readonly ServiceStatement[], signal: AbortSignal): Promise<readonly Effects[]>;
  /** Present exactly where `interactiveTransactions` is claimed. */
  openTransaction?(signal: AbortSignal): Promise<ServiceTransaction>;
  close(): Promise<void>;
}

/**
 * The statements of `transaction()` for a service. They are markers that the platform turns into calls
 * on `ServiceTransaction`; no core ever sees them.
 */
export const SERVICE_TRANSACTIONS = Object.freeze({ begin: "\0begin", commit: "\0commit", rollback: "\0rollback" });

export interface ServiceEngine extends EngineDescriptor {
  readonly class: "service";
  newCore(credentials: SealedCredentials): ServiceCore;
  /**
   * True for SQL text the driver must not send: a transaction statement written by hand has no place
   * where a call is its own stream. First words only: a best-effort guard.
   */
  refusedStatement(sql: string): boolean;
  /**
   * Statements that leave state behind them: a setting, an attached database, a temporary object. Absent
   * where a call leaves nothing. A pooled call refuses them. `connection`: the state stays with the
   * core's own connection, so a session that ran one is closed at release. `shared`: no close removes it,
   * so a held connection refuses them too. `changedBy` reads first words: a best-effort guard.
   */
  readonly sessionState?: { readonly scope: "connection" | "shared"; changedBy(sql: string): boolean } | undefined;
}

export interface ServicePool extends Pool {
  /** The statement's effects, with no rows. A service may be unable to give both in one call. */
  run(sql: string, params?: readonly Param[], options?: Pick<QueryOptions, "signal">): Promise<Effects>;
  /** One atomic batch. Effects only, never rows. */
  batch(statements: readonly { readonly sql: string; readonly params?: readonly Param[] }[], options?: Pick<QueryOptions, "signal">): Promise<readonly Effects[]>;
}

/** A failed batch. `batchIndex` is absent where the service does not name the statement. */
export class BatchError extends DriverError {
  readonly batchIndex: number | undefined;

  constructor(f: ErrorFields, batchIndex: number | undefined) {
    super(f);
    this.name = "BatchError";
    this.batchIndex = batchIndex;
  }
}
