// The error vocabulary of ADR 061 as platform types. tests/contract/vocabulary.test.ts holds these lists
// equal to spec/error-taxonomy.schema.json.

export const ERROR_CLASSES = [
  "connection", "auth", "tls", "protocol", "syntax", "constraint", "serialization",
  "deadlock", "timeout", "cancelled", "resource", "capability", "internal", "data",
] as const;
export const PHASES = ["connect", "auth", "prepare", "bind", "execute", "fetch", "commit", "close", "queue"] as const;
export const STATEMENT_OUTCOMES = [
  "not-sent", "rejected-no-effects", "rejected-effects-possible", "applied", "partially-applied", "unknown",
] as const;
export const TRANSACTION_STATES = [
  "none", "open", "committed", "rolled-back", "implicitly-committed", "failed-open", "unknown",
] as const;
export const RETRIES = ["safe", "safe-in-new-transaction", "never", "caller-decides"] as const;

export type ErrorClass = (typeof ERROR_CLASSES)[number];
export type Phase = (typeof PHASES)[number];
export type StatementOutcome = (typeof STATEMENT_OUTCOMES)[number];
export type TransactionState = (typeof TRANSACTION_STATES)[number];
export type Retry = (typeof RETRIES)[number];

export interface VendorInfo {
  readonly code: string | number;
  readonly sqlState?: string;
}

export interface ErrorFields {
  readonly class: ErrorClass;
  readonly phase: Phase;
  readonly statementOutcome: StatementOutcome;
  readonly transactionState: TransactionState;
  readonly retry: Retry;
  /** Never the server's text (ADR 061 decision 3). */
  readonly message: string;
  readonly redacted: boolean;
  readonly vendor?: VendorInfo | undefined;
  /** The id of a condition in spec/errors/taxonomy.json that the driver raised itself. */
  readonly condition?: string | undefined;
}

export class DriverError extends Error implements ErrorFields {
  readonly class: ErrorClass;
  readonly phase: Phase;
  readonly statementOutcome: StatementOutcome;
  readonly transactionState: TransactionState;
  readonly retry: Retry;
  readonly redacted: boolean;
  readonly vendor: VendorInfo | undefined;
  readonly condition: string | undefined;

  constructor(f: ErrorFields) {
    super(f.message);
    this.name = "DriverError";
    this.class = f.class;
    this.phase = f.phase;
    this.statementOutcome = f.statementOutcome;
    this.transactionState = f.transactionState;
    this.retry = f.retry;
    this.redacted = f.redacted;
    this.vendor = f.vendor;
    this.condition = f.condition;
  }
}

/** The typed abort error. `name` is `AbortError`, as for any aborted web API. */
export class AbortError extends DriverError {
  constructor(f: ErrorFields) {
    super(f);
    this.name = "AbortError";
  }
}

/**
 * What a lookup needs to ask the server what became of a transaction, and nothing else (ADR 057, ADR 067).
 * Plain data: it can be stored and resolved later, by another pool on the same server.
 */
export interface CommitToken {
  readonly engine: string;
  readonly id: string;
}

export type CommitOutcome = "committed" | "not-committed" | "unknown";

/**
 * The connection was lost, or the reply was given up, after COMMIT was written. The driver never
 * resolves this and never retries. `token` is present when the transaction asked for a verifiable commit.
 */
export class CommitOutcomeUnknownError extends DriverError {
  readonly token: CommitToken | undefined;

  constructor(f: ErrorFields, token: CommitToken | undefined) {
    super(f);
    this.name = "CommitOutcomeUnknownError";
    this.token = token;
  }
}
