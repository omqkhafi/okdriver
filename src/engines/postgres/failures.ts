// What the engine states for the platform's failure semantics (ADR 064 decision 6, ADR 067).
import type { CommitProbe, InFlightProbe, TransactionState } from "../../platform/contracts/index.ts";
import type { CancelKey } from "./core.ts";

/** White space and comments before the first word. A nested comment is not followed: a best-effort guard. */
const SKIP = String.raw`^(?:\s|--[^\n]*\n|/\*[\s\S]*?\*/)*`;
const REFUSED = new RegExp(`${SKIP}(?:set(?!\\s+(?:local|transaction|constraints)\\b)|reset|listen)\\b`, "i");
const LISTEN = new RegExp(`${SKIP}listen\\b`, "i");

export function refusedOnPooled(sql: string): "session-statement-on-pooled-query" | "listen-on-pooled-statement" | undefined {
  // `test` builds no match array: this runs on every pooled query.
  if (!REFUSED.test(sql)) return undefined;
  return LISTEN.test(sql) ? "listen-on-pooled-statement" : "session-statement-on-pooled-query";
}

const first = (rows: readonly unknown[]): unknown => (rows[0] as unknown[] | undefined)?.[0];

export const commitProbe: CommitProbe = {
  capture: "SELECT pg_current_xact_id()::text",
  lookup: (id) => ({ sql: "SELECT pg_xact_status($1::xid8)", params: [id] }),
  verdict(rows) {
    const status = first(rows);
    return status === "committed" ? "committed" : status === "aborted" ? "not-committed" : status === "in progress" ? "pending" : "unknown";
  },
};

export const inFlight: InFlightProbe = {
  lookup: (key) => ({ sql: "SELECT state FROM pg_stat_activity WHERE pid = $1::int4", params: [(key as CancelKey).pid] }),
  verdict(rows) {
    // No row is not evidence: behind a pooler nobody declared, the key is not a backend's.
    const state = first(rows);
    if (typeof state !== "string") return "unknown";
    return state === "active" ? "running" : state.startsWith("idle") ? "gone" : "unknown";
  },
};

/**
 * DDL is transactional here, so only a statement that names the end, or a COMMIT that the server
 * rejected, ends a transaction. The first word only: whether it ended is the server's status.
 */
export function transactionEnd(sql: string, failure: unknown): TransactionState {
  if (failure !== undefined) return "rolled-back";
  const word = /^\s*(\w+)/.exec(sql)?.[1]?.toLowerCase();
  return word === "rollback" || word === "abort" ? "rolled-back" : word === "commit" || word === "end" ? "committed" : "unknown";
}
