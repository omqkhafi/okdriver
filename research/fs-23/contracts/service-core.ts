// FS-23 candidate ServiceCore v0. Interface only: types, no runtime code. A research artifact, not a contract
// of OKDriver (ADR 031: the final contract is written in P2 from findings).

/** A cell or a parameter. An integer cell is `bigint` from an exact target, `number` from a checked-number one. */
export type Value = null | number | bigint | string | Uint8Array;

/** Positional parameters only: two of the four targets have no named parameters. */
export interface Statement {
  readonly sql: string;
  readonly params: readonly Value[];
}

export interface Column {
  readonly name: string;
  /** What the target reports as the column's type, or null. Not always the declared type. */
  readonly reportedType: string | null;
}

export interface Rows {
  readonly columns: readonly Column[];
  readonly rows: readonly (readonly Value[])[];
}

export interface Effects {
  /** Rows changed by this statement itself; null when the target does not say. */
  readonly affectedRows: number | null;
  /** The connection's last inserted rowid after the statement. Meaningful only if the statement inserted. */
  readonly lastInsertId: bigint | number | null;
}

/** Stated by the core after `open`. The capability model reads this and never a transport. */
export interface ServiceCaps {
  readonly interactiveTransactions: boolean;
  readonly atomicBatch: boolean;
  /** "timeout-only": a running statement stops only at a time limit set in advance. */
  readonly cancel: "none" | "timeout-only";
  /** False: the call runs on the calling thread and an abort cannot release the caller early. */
  readonly abortReleasesCaller: boolean;
  /** "checked-number": integers above 2^53-1 are refused with a data error, never rounded. */
  readonly int64: "exact" | "checked-number";
}

export interface ServiceFacts {
  readonly version: string | null;
  readonly capabilities: ServiceCaps;
}

export type ServiceErrorClass =
  | "syntax" | "constraint" | "data" | "capability" | "auth" | "connection" | "cancelled" | "timeout" | "resource" | "internal";

export interface ServiceErrorInfo {
  readonly class: ServiceErrorClass;
  /** "rejected": the target refused the statement. "unknown": it may have been applied. */
  readonly outcome: "not-sent" | "rejected" | "unknown";
  /** The target's own code token, or null. */
  readonly code: string | null;
  /** Index of the failing statement of a batch, or null. */
  readonly batchIndex: number | null;
  readonly message: string;
}

/** Every method of a core rejects with an Error that also has these fields. */
export type ServiceError = Error & ServiceErrorInfo;

export interface ServiceTransaction {
  query(statement: Statement, signal: AbortSignal): Promise<Rows>;
  run(statement: Statement, signal: AbortSignal): Promise<Effects>;
  commit(signal: AbortSignal): Promise<void>;
  rollback(signal: AbortSignal): Promise<void>;
}

/** The core owns its transport, its authentication and its transaction statements. */
export interface ServiceCore {
  open(signal: AbortSignal): Promise<ServiceFacts>;
  query(statement: Statement, signal: AbortSignal): Promise<Rows>;
  run(statement: Statement, signal: AbortSignal): Promise<Effects>;
  /** All statements apply or none does. Effects only: D1 returns batch rows keyed by name. */
  batch(statements: readonly Statement[], signal: AbortSignal): Promise<readonly Effects[]>;
  /** Present exactly when `capabilities.interactiveTransactions` is true. */
  openTransaction?(signal: AbortSignal): Promise<ServiceTransaction>;
  close(): Promise<void>;
}
