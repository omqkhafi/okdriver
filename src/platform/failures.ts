// The errors the platform raises itself. Each row copies a condition of spec/errors/taxonomy.json
// (tests/contract/vocabulary.test.ts compares them). Errors are built on the failure path only.
import { AbortError, DriverError, type ErrorClass, type ErrorFields, type Phase, type Retry, type StatementOutcome, type TransactionState } from "./contracts/index.ts";

interface Row {
  readonly class: ErrorClass;
  readonly phase: Phase;
  readonly statementOutcome: StatementOutcome;
  readonly transactionState: TransactionState;
  readonly retry: Retry;
  readonly message: string;
}

const row = (c: ErrorClass, phase: Phase, statementOutcome: StatementOutcome, retry: Retry, message: string): Row => ({
  class: c,
  phase,
  statementOutcome,
  transactionState: statementOutcome === "unknown" ? "unknown" : "none",
  retry,
  message,
});

export const CONDITIONS = {
  "abort-while-queued": row("cancelled", "queue", "not-sent", "caller-decides", "aborted while waiting for admission"),
  "abort-before-send": row("cancelled", "execute", "not-sent", "caller-decides", "aborted before send"),
  "abort-after-send": row("cancelled", "execute", "unknown", "never", "aborted after send; the caller is detached and the outcome is unknown"),
  "transaction-aborted": { ...row("cancelled", "execute", "rejected-no-effects", "caller-decides", "aborted before COMMIT was sent; the transaction was rolled back or its connection discarded"), transactionState: "rolled-back" },
  "admission-timeout": row("timeout", "queue", "not-sent", "safe", "no session was admitted before the deadline"),
  "connect-failed": row("connection", "connect", "not-sent", "safe", "every connect attempt failed"),
  "dead-peer-in-flight": row("connection", "execute", "unknown", "never", "the peer is dead; the outcome of the statement is unknown"),
  "dead-peer-waiter": row("connection", "queue", "not-sent", "safe", "the connection died before the statement was sent"),
  "commit-outcome-unknown": row("connection", "commit", "unknown", "never", "the connection was lost around COMMIT; the outcome is unknown"),
  "session-statement-on-pooled-query": row("capability", "execute", "not-sent", "never", "a statement that changes connection state is refused on pool.query; use a held connection where the endpoint keeps session state, or tx({ settings }) where the engine has it"),
  "listen-on-pooled-statement": row("capability", "execute", "not-sent", "never", "LISTEN on a pooled statement loses notifications; use a dedicated listen connection"),
  "session-state-refused": row("capability", "execute", "not-sent", "never", "a statement that sets session state is refused on a held connection behind shared backends; nothing was sent"),
  "message-too-large": row("resource", "execute", "unknown", "never", "a server message is over the size limit (option maxMessageBytes); the connection was discarded"),
  "protocol-violation": row("protocol", "execute", "unknown", "never", "the peer sent bytes that break the protocol"),
  "unsupported-capability": row("capability", "execute", "not-sent", "never", "this target does not support the operation"),
  "transaction-ended": row("internal", "execute", "not-sent", "never", "the server ended the transaction; nothing more is sent in it"),
  "handle-released": row("internal", "execute", "not-sent", "never", "the handle was already released (generation counter mismatch)"),
} as const satisfies Record<string, Row>;

export type ConditionName = keyof typeof CONDITIONS;

export function fail(condition: ConditionName, override?: Partial<ErrorFields>): DriverError {
  const fields: ErrorFields = { ...CONDITIONS[condition], redacted: false, condition, ...override };
  return fields.class === "cancelled" ? new AbortError(fields) : new DriverError(fields);
}

export function closed(): DriverError {
  return new DriverError({ class: "cancelled", phase: "queue", statementOutcome: "not-sent", transactionState: "none", retry: "never", redacted: false, message: "the pool is closed" });
}
