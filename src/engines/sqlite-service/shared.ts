// What the SQLite-family service engines share (ADR 071): the descriptor, the classes of SQLite code
// tokens and the guard on transaction statements. Nothing here knows a transport.
import { narrow, NO_CAPABILITIES, endpointRestrictions, SERVICE_TRANSACTIONS } from "../../platform/contracts/index.ts";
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

/** After white space, comments and empty statements. */
const LEAD = /^(?:\s|;|--[^\n]*(?:\n|$)|\/\*[\s\S]*?(?:\*\/|$))*/.source;
const TRANSACTION_WORD = new RegExp(`${LEAD}(?:begin|commit|end|rollback|savepoint|release)\\b`, "i");
const SESSION_WORD = new RegExp(`${LEAD}(?:pragma|attach|detach|create)\\b`, "i");

export const COMMENT = /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;
const NAME = /(?:"[^"]*"|'[^']*'|`[^`]*`|\[[^\]]*\]|\w+)/.source;
/** A PRAGMA with a value, as `name = v` or `name(v)`. */
const PRAGMA_VALUE = new RegExp(`^[\\s;]*pragma\\s*(?:${NAME}\\s*\\.\\s*)?(${NAME})\\s*([=(])`, "i");
/** Those whose argument says what to read. */
const READS = /^(?:table_info|table_xinfo|table_list|index_list|index_info|index_xinfo|foreign_key_list|foreign_key_check|integrity_check|quick_check)$/i;
const TEMPORARY = /^[\s;]*create\s+(?:(?:temp|temporary)\b|(?:unique\s+|virtual\s+)?(?:table|view|index|trigger)\s+(?:if\s+not\s+exists\s+)?(?:temp|"temp"|'temp'|`temp`|\[temp\])\s*\.)/i;

/**
 * True for one statement that leaves state behind it: a PRAGMA write, ATTACH, DETACH, or a temporary
 * object. `exempt` names a pragma that the target resets by itself. Read from the first words.
 */
export function changesSession(sql: string, exempt?: string): boolean {
  if (!SESSION_WORD.test(sql)) return false;
  const text = sql.replace(COMMENT, " ");
  if (/^[\s;]*(?:attach|detach)\b/i.test(text) || TEMPORARY.test(text)) return true;
  const [, written, form] = PRAGMA_VALUE.exec(text) ?? [];
  if (written === undefined) return false;
  const name = written.replace(/^["'`[]|["'`\]]$/g, "").toLowerCase();
  return name !== exempt && !(form === "(" && READS.test(name));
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
