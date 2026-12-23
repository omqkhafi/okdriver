// What the family states for the platform's failure semantics (ADR 064 decision 7, ADR 067).
import type { DriverError, InFlightProbe, TransactionState } from "../../platform/contracts/index.ts";

/** White space and comments before the first word; `/*!` comments are code to the server and are not read. */
const SKIP = String.raw`^(?:\s|(?:--\s|#)[^\n]*\n|/\*(?!!)[\s\S]*?\*/)*`;
const REFUSED = new RegExp(`${SKIP}(?:set(?!\\s+transaction\\b)|use)\\b`, "i");

export function refusedOnPooled(sql: string): "session-statement-on-pooled-query" | undefined {
  return REFUSED.test(sql) ? "session-statement-on-pooled-query" : undefined;
}

export const inFlight: InFlightProbe = {
  // `key` is the greeting's connection id, a number; this skeleton has no parameters.
  lookup: (key) => ({ sql: `SELECT command FROM information_schema.processlist WHERE id = ${Number(key)}`, params: [] }),
  verdict(rows) {
    // The login proved that the id is the server's own (no proxy), so no row means the thread is gone.
    if (rows.length === 0) return "gone";
    return (rows[0] as unknown[])[0] === "Sleep" ? "gone" : "running";
  },
};

/**
 * Statements that commit the open transaction before they run, so also when they then fail. TEMPORARY
 * tables do not commit, and their transaction is then still open: this is not asked.
 */
const COMMITS_FIRST = new RegExp(`${SKIP}(?:create|alter|drop|truncate|rename|grant|revoke|lock|analyze|optimize|repair|set\\s+(?:@@)?(?:session\\s+)?autocommit|start\\s+transaction|begin(?!\\s+not\\b))\\b`, "i");
/**
 * Statements that cannot commit, also not through a function or a trigger. Anything else, such as
 * `CALL`, may have committed before it met a deadlock or a timeout, and nothing tells: the server's
 * status and its tracker read the same after a commit and after a rollback.
 */
const CANNOT_COMMIT = new RegExp(`${SKIP}(?:\\(\\s*)*(?:select|insert|update|delete|replace|with|do|load\\s+(?:data|xml))\\b`, "i");
const ROLLBACK = new RegExp(`${SKIP}rollback\\b`, "i");
const COMMIT = new RegExp(`${SKIP}commit\\b`, "i");

/**
 * The status flags and the tracker say that a transaction is over, not how. A DDL statement or a new
 * transaction committed it, whatever its error: a metadata lock timeout behind the implicit commit is
 * also 1205. Otherwise a deadlock or lock wait timeout that ended it rolled it back, where the statement
 * could not have committed first.
 */
export function transactionEnd(sql: string, failure: DriverError | undefined): TransactionState {
  if (COMMITS_FIRST.test(sql)) return "implicitly-committed";
  if (failure !== undefined) return (failure.class === "deadlock" || failure.class === "timeout") && CANNOT_COMMIT.test(sql) ? "rolled-back" : "unknown";
  return ROLLBACK.test(sql) ? "rolled-back" : COMMIT.test(sql) ? "committed" : "unknown";
}
