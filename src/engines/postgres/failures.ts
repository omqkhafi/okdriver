// What the engine states for the platform's failure semantics (ADR 064 decision 6, ADR 067).
import type { CommitProbe, InFlightProbe, TransactionState } from "../../platform/contracts/index.ts";
import type { CancelKey } from "./core.ts";

/** White space, comments and empty statements before the first word. A nested comment is not followed: a best-effort guard. */
const SKIP = String.raw`^(?:\s|;|--[^\n]*\n|/\*[^*]*(?:\*(?!/)[^*]*)*\*/)*`;
/** Between two words. */
const GAP = String.raw`(?:\s|--[^\n]*\n|/\*[^*]*(?:\*(?!/)[^*]*)*\*/)+`;
const PREPARE = String.raw`prepare\b(?!${GAP}transaction(?:\s|/\*[^*]*(?:\*(?!/)[^*]*)*\*/)*(?:e|u&)?')`;
const HELD_CURSOR = String.raw`declare${GAP}(?:"(?:[^"]|"")*"|[^\s"/]+)${GAP}(?:(?:binary|asensitive|insensitive|scroll|no${GAP}scroll)${GAP})*cursor${GAP}with${GAP}hold\b`;
/** What the first words alone tell. */
const REFUSED = new RegExp(`${SKIP}(?:(?:set(?!\\s+(?:local|transaction|constraints)\\b)|reset|listen|load)\\b|${PREPARE}|${HELD_CURSOR})`, "i");
const LISTEN = new RegExp(`${SKIP}listen\\b`, "i");

// A temporary object is named further in. These four find the few statements worth reading whole.
const CREATES = new RegExp(`${SKIP}(?:create|explain)\\b`, "i");
const TEMP = /temp/i;
const SELECTS = new RegExp(`${SKIP}(?:\\(\\s*)*(?:select|with)\\b`, "i");
const MAY_BE_INTO_TEMP = new RegExp(`\\binto${GAP}(?:(?:global|local|temp|temporary|table)\\b|"?pg_temp)`, "i");

/** Literals and comments, in one pass so that neither is found inside the other or inside a quoted name. */
const OPAQUE = /((?<![\w$])e'(?:[^'\\]|\\[\s\S]|'')*'|'(?:[^']|'')*'|(\$(?:[a-z_]\w*)?\$)[\s\S]*?\2)|("(?:[^"]|"")*")|--[^\n]*|\/\*[\s\S]*?\*\//gi;
/** EXPLAIN ANALYZE runs the statement behind it. */
const ANALYZED = /^[\s;]*explain\s*(?:\((?=[^)]*\banaly[sz]e\b(?!\s+(?:false|off|0)\b))[^)]*\)|analy[sz]e\b(?:\s+verbose\b)?)\s*/i;
/** TEMP or TEMPORARY, or an object named into the temporary schema. */
const CREATE_TEMP = /^[\s;]*create\s+(?:(?:or\s+replace\s+)?(?:(?:global|local)\s+)?(?:temp|temporary)\b|(?:[a-z]+\s+){1,5}?"?pg_temp(?:_\d+)?"?\s*\.)/i;
const SELECT = /^[\s;]*(?:\(\s*)*(?:select|with)\b/i;
/** A bare TEMP needs a name behind it: `INTO temp FROM t` makes a lasting table called temp. */
const INTO_TEMP = /(?<!\b(?:insert|merge)\s+)\binto\s+(?:(?:(?:global|local)\s+)?(?:temp|temporary)\s+(?!(?:from|where|group|having|window|union|intersect|except|order|limit|offset|fetch|for)\b)(?=[^\s;(),.])|(?:table\s+)?"?pg_temp(?:_\d+)?"?\s*\.)/i;
const ON_COMMIT_DROP = /\bon\s+commit\s+drop\b/i;

/** A temporary object that outlives its transaction. ON COMMIT DROP leaves nothing behind. */
function keepsTemporary(sql: string): boolean {
  const text = sql.replace(OPAQUE, (_, literal, _tag, name) => (literal === undefined ? (name ?? " ") : "''")).replace(ANALYZED, "");
  if (CREATE_TEMP.test(text)) return !ON_COMMIT_DROP.test(text);
  return SELECT.test(text) && INTO_TEMP.test(text);
}

export function refusedOnPooled(sql: string): "session-statement-on-pooled-query" | "listen-on-pooled-statement" | undefined {
  // `test` builds no match array: this runs on every pooled query, and an ordinary one ends here.
  if (REFUSED.test(sql)) return LISTEN.test(sql) ? "listen-on-pooled-statement" : "session-statement-on-pooled-query";
  if (SELECTS.test(sql) ? !MAY_BE_INTO_TEMP.test(sql) : !(CREATES.test(sql) && TEMP.test(sql))) return undefined;
  return keepsTemporary(sql) ? "session-statement-on-pooled-query" : undefined;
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
  lookup: (key) => ({ sql: "SELECT state, wait_event FROM pg_stat_activity WHERE pid = $1::int4", params: [(key as CancelKey).pid] }),
  verdict(rows) {
    // No row is not evidence: behind a pooler nobody declared, the key is not a backend's.
    const [state, waits] = (rows[0] as unknown[] | undefined) ?? [];
    if (typeof state !== "string") return "unknown";
    // A backend that waits to read from its client runs nothing, whatever `state` says: it is `active`
    // from the Parse on, also while the rest of the statement never comes (ADR 075). `ClientWrite`, a
    // result the client reads slowly, is not this.
    if (waits === "ClientRead") return "gone";
    return state === "active" ? "running" : state.startsWith("idle") ? "gone" : "unknown";
  },
};

/**
 * For an end that no command tag named (the core's `endedAs` has the others): DDL is transactional here,
 * so a failure ended the transaction by rolling it back. Nothing is read from the SQL text.
 */
export function transactionEnd(_sql: string, failure: unknown): TransactionState {
  return failure === undefined ? "unknown" : "rolled-back";
}
