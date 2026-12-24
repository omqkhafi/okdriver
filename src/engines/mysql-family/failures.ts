// What the family states for the platform's failure semantics (ADR 064 decision 7, ADR 067).
import type { DriverError, InFlightProbe, TransactionState } from "../../platform/contracts/index.ts";

/** White space and comments before the first word; `/*!` comments are code to the server and are not read. */
const SKIP = String.raw`^(?:\s|(?:--\s|#)[^\n]*\n|/\*(?!!)[^*]*(?:\*(?!/)[^*]*)*\*/)*`;
/** As SKIP, and the opening of an executable comment, whose text the server runs. */
const CODE_SKIP = String.raw`^(?:\s|(?:--\s|#)[^\n]*\n|/\*M?!\d*|\*/|/\*(?!M?!)[^*]*(?:\*(?!/)[^*]*)*\*/)*`;
/** Between two words. */
const GAP = String.raw`(?:\s|(?:--\s|#)[^\n]*\n|/\*M?!\d*|\*/|/\*(?!M?!)[^*]*(?:\*(?!/)[^*]*)*\*/)+`;
const NAME = String.raw`(?:${"`"}(?:[^${"`"}]|${"``"})*${"`"}|[^\s${"`"}/.]+)`;
/** Each leaves state on the session: variables, the database, temporary objects, prepared statements, locks and handlers. */
const LEAVES = [
  String.raw`(?:set(?!\s+transaction\b)|prepare)\b`,
  String.raw`create${GAP}(?:or${GAP}replace${GAP})?temporary\b`,
  String.raw`lock${GAP}(?:tables?|instance)\b`,
  String.raw`flush${GAP}(?:(?:local|no_write_to_binlog)${GAP})?tables?\b[\s\S]*?\b(?:with${GAP}read${GAP}lock|for${GAP}export)\b`,
  String.raw`backup${GAP}(?:lock\b|stage${GAP}(?!end\b))`,
  String.raw`handler${GAP}${NAME}(?:\s*\.\s*${NAME})?${GAP}open\b`,
  String.raw`get${GAP}(?:(?:current|stacked)${GAP})?diagnostics\b`,
];
const REFUSED = new RegExp(`${CODE_SKIP}(?:${LEAVES.join("|")})`, "i");
/**
 * Not read inside an executable comment: on a connection without a database the schema tracker sees
 * such a USE, and the connection is not pooled.
 */
const USE = new RegExp(`${SKIP}use\\b`, "i");

// SELECT ... INTO @variable names it further in. These find the few statements worth reading whole.
const SELECTS = new RegExp(`${CODE_SKIP}(?:\\(\\s*)*(?:select|with|table|values|analyze)\\b`, "i");
const MAY_BE_INTO_VARIABLE = new RegExp(`\\binto(?:${GAP})?@`, "i");
/** Literals, names and comments in one pass; an executable comment's marks go, its text stays. */
const OPAQUE = /('(?:[^'\\]|\\[\s\S]|'')*'|"(?:[^"\\]|\\[\s\S]|"")*")|(`(?:[^`]|``)*`)|\/\*M?!\d*|\*\/|\/\*[\s\S]*?\*\/|(?:--\s|#)[^\n]*/g;
const INTO_VARIABLE = /\binto\s*@/i;

/**
 * On its own: with the copy written into `refusedOnPooled`, the pooled query path of the allocation
 * gate cost 60 B more per query on Node, though no copy was made.
 */
function intoVariable(sql: string): boolean {
  return INTO_VARIABLE.test(sql.replace(OPAQUE, (_, literal, name) => (literal === undefined ? (name ?? " ") : "''")));
}

export function refusedOnPooled(sql: string): "session-statement-on-pooled-query" | undefined {
  // `test` builds no match array: this runs on every pooled query, and an ordinary one ends here.
  if (REFUSED.test(sql) || USE.test(sql)) return "session-statement-on-pooled-query";
  if (!SELECTS.test(sql) || !MAY_BE_INTO_VARIABLE.test(sql)) return undefined;
  return intoVariable(sql) ? "session-statement-on-pooled-query" : undefined;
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
