// What the SQLite-family service engines share (ADR 071): the descriptor, the classes of SQLite code
// tokens and the guards on transaction statements. Nothing here knows a transport.
import { narrow, NO_CAPABILITIES, endpointRestrictions, LEAD, READING_PRAGMAS, SERVICE_TRANSACTIONS, sessionStatement } from "../../platform/contracts/index.ts";
import type { CapabilitySet, ErrorClass, ErrorFields, Field, Phase, SealedCredentials, ServiceCore, ServiceEngine, StatementOutcome, TransactionState, TxStatus } from "../../platform/contracts/index.ts";

/** What a failure is, in words that hold nothing the service wrote. `code` is a token, never a text. */
export interface Classified {
  readonly class: ErrorClass;
  readonly outcome: StatementOutcome;
  readonly code?: string | undefined;
}

/** A token only: a server that puts anything else in its code field gets no code. */
const TOKEN = /^[A-Z][A-Z_]{0,63}$/;

export function byCode(code: string | undefined): Classified {
  const token = code !== undefined && TOKEN.test(code) ? code : undefined;
  if (token === undefined) return { class: "internal", outcome: "unknown" };
  if (token.startsWith("SQLITE_CONSTRAINT")) return { class: "constraint", outcome: "rejected-effects-possible", code: token };
  if (token === "SQLITE_ERROR" || token === "SQL_PARSE_ERROR") return { class: "syntax", outcome: "rejected-no-effects", code: token };
  if (token.startsWith("SQLITE_BUSY") || token.startsWith("SQLITE_LOCKED")) return { class: "timeout", outcome: "rejected-no-effects", code: token };
  if (token === "SQLITE_FULL") return { class: "resource", outcome: "rejected-effects-possible", code: token };
  if (token === "SQLITE_AUTH") return { class: "capability", outcome: "rejected-no-effects", code: token };
  // The server ended a held transaction by its own time limit.
  if (token === "TRANSACTION_TIMEOUT" || token === "STREAM_EXPIRED") return { class: "timeout", outcome: "rejected-effects-possible", code: token };
  return { class: "internal", outcome: "unknown", code: token };
}

export function fields(id: string, c: Classified, context: { readonly phase: Phase; readonly tx: TxStatus }): ErrorFields {
  const connect = context.phase === "connect";
  const statementOutcome = connect ? "not-sent" : c.outcome;
  return {
    class: c.class,
    phase: context.phase,
    statementOutcome,
    transactionState: context.tx === "in-transaction" ? "open" : statementOutcome === "unknown" ? "unknown" : "none",
    retry: "never",
    redacted: true,
    ...(c.code === undefined ? {} : { vendor: { code: c.code } }),
    message: `${id}: ${c.code ?? "no code"} (${c.class})`,
  };
}

const TRANSACTION_WORD = new RegExp(`${LEAD}(?:begin|commit|end|rollback|savepoint|release)\\b`, "i");

/**
 * True for one statement that leaves state behind it: a PRAGMA write (EXPLAIN in front does not stop it
 * from being applied), ATTACH, DETACH, or a temporary object. `exempt` names a pragma that the target
 * resets by itself. Read from the first words.
 */
export function changesSession(sql: string, exempt?: string): boolean {
  const statement = sessionStatement(sql, true);
  if (statement?.kind !== "pragma") return statement !== undefined;
  return statement.name !== exempt && !(statement.form === "(" && READING_PRAGMAS.test(statement.name));
}

export const column = (name: string, type: string | null): Field => ({ name, typeId: type ?? "", format: "text", flags: 0 });

/** What a target claims, on top of what every service of this family has. */
export function claims(own: Partial<CapabilitySet>): CapabilitySet {
  return Object.freeze({ ...NO_CAPABILITIES, rawCells: true, queryResult: "separate", batchResult: "counts-only", ...own });
}

export function serviceEngine(
  id: string,
  capabilities: CapabilitySet,
  newCore: (credentials: SealedCredentials) => ServiceCore,
  classify: (raw: unknown) => Classified,
  sessionState?: ServiceEngine["sessionState"],
): ServiceEngine {
  return {
    sessionState,
    id,
    class: "service",
    contractVersion: "0.1.0",
    transactions: SERVICE_TRANSACTIONS,
    newCore,
    capabilities: (_facts, endpoint) => narrow(capabilities, endpointRestrictions(endpoint)),
    pooler: () => null,
    mapError: (raw, context) => fields(id, classify(raw), context),
    refusedStatement: (sql) => TRANSACTION_WORD.test(sql),
    transactionEnd: (_sql, failure): TransactionState => (failure === undefined || failure.class === "connection" ? "unknown" : "rolled-back"),
  };
}
