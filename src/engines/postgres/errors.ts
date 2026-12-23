// Vendor code to fields. The full table is spec/errors/tables/postgres.json; this skeleton reads the
// class from the SQLSTATE and never copies server text (ADR 061 decision 3).
import type { ErrorClass, ErrorFields, Phase, TransactionState, TxStatus } from "../../platform/contracts/index.ts";
import type { ServerError, UnsupportedAuth } from "./core.ts";

const BY_PREFIX: Record<string, ErrorClass> = {
  "08": "connection", "0A": "capability", "22": "data", "23": "constraint", "28": "auth", "42": "syntax", "53": "resource",
};
const BY_CODE: Record<string, ErrorClass> = {
  "40001": "serialization", "40P01": "deadlock", "57014": "cancelled",
  // The server is closing the connection: shutdown, crash, or not accepting.
  "57P01": "connection", "57P02": "connection", "57P03": "connection",
};

export function stateOf(tx: TxStatus): TransactionState {
  return tx === "idle" ? "none" : tx === "in-transaction" ? "open" : tx === "failed" ? "failed-open" : "unknown";
}

export function mapError(raw: unknown, context: { readonly phase: Phase; readonly tx: TxStatus }): ErrorFields {
  const at = { phase: context.phase, transactionState: stateOf(context.tx) };
  if (raw instanceof Error) {
    const bind = context.phase === "bind";
    return { ...at, class: "data", statementOutcome: bind ? "not-sent" : "applied", retry: "never", redacted: false, message: raw.message };
  }
  if ((raw as UnsupportedAuth).kind === "unsupported-auth") {
    return { ...at, class: "auth", phase: "auth", statementOutcome: "not-sent", retry: "never", redacted: false, message: "the server asked for an unsupported authentication method" };
  }
  const { code } = raw as ServerError;
  const cls = BY_CODE[code] ?? BY_PREFIX[code.slice(0, 2)] ?? "internal";
  const before = context.phase === "connect" || context.phase === "auth";
  return {
    ...at,
    class: cls,
    statementOutcome: before ? "not-sent" : cls === "syntax" ? "rejected-no-effects" : "rejected-effects-possible",
    retry: cls === "serialization" || cls === "deadlock" ? "safe-in-new-transaction" : "never",
    redacted: true,
    vendor: { code, sqlState: code },
    message: `postgres ${code} ${cls}`,
  };
}
