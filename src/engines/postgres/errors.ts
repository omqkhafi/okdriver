// Vendor code to fields. The full table is spec/errors/tables/postgres.json; this skeleton reads the
// class from the SQLSTATE and never copies server text (ADR 061 decision 3).
import { codecErrorFields, isSqlState, type CodecFailure, type ErrorClass, type ErrorFields, type Phase, type TransactionState, type TxStatus } from "../../platform/contracts/index.ts";
import type { ServerError, UnsupportedAuth, UnsupportedCopy } from "./core.ts";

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
  // A library's message can quote the value it failed on: none is copied, and no `cause` is kept.
  if (raw instanceof Error) {
    const direction = context.phase === "bind" ? "encode" : "decode";
    return codecErrorFields("postgres", { kind: "codec", direction, reason: "the driver's codec failed" }, context.phase, at.transactionState);
  }
  if ((raw as CodecFailure).kind === "codec") return codecErrorFields("postgres", raw as CodecFailure, context.phase, at.transactionState);
  if ((raw as UnsupportedAuth).kind === "unsupported-auth") {
    return { ...at, class: "auth", phase: "auth", statementOutcome: "not-sent", retry: "never", redacted: false, message: "the server asked for an unsupported authentication method" };
  }
  if ((raw as UnsupportedCopy).kind === "copy") {
    const into = (raw as UnsupportedCopy).direction === "in";
    return {
      ...at,
      class: "capability",
      statementOutcome: into ? "rejected-no-effects" : "applied",
      retry: "never",
      redacted: false,
      condition: into ? "copy-in-refused" : "copy-out-refused",
      message: into ? "COPY FROM STDIN is not supported; the copy was failed" : "COPY TO STDOUT is not supported; the data was read and dropped",
    };
  }
  const sent = (raw as ServerError).code;
  const code = isSqlState(sent) ? sent : undefined;
  const cls = code === undefined ? "internal" : (BY_CODE[code] ?? BY_PREFIX[code.slice(0, 2)] ?? "internal");
  const before = context.phase === "connect" || context.phase === "auth";
  return {
    ...at,
    class: cls,
    statementOutcome: before ? "not-sent" : cls === "syntax" ? "rejected-no-effects" : "rejected-effects-possible",
    retry: cls === "serialization" || cls === "deadlock" ? "safe-in-new-transaction" : "never",
    redacted: true,
    ...(code === undefined ? {} : { vendor: { code, sqlState: code } }),
    message: code === undefined ? `postgres ${cls}` : `postgres ${code} ${cls}`,
  };
}
