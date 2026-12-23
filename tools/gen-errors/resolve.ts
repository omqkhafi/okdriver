// The generic mapping logic (ADR 061). It reads the tables as data and has no branch on a target name.
// Server free text (message, detail, hint, where) is matched against and copied into the result only on
// an explicit opt-in (ER-04). The generated file binds these functions to the tables.
import type {
  Attempt, Condition, DriverErrorShape, ErrorContext, ObjectName, RawError, Retry, Rule, StatementOutcome, Table, TransactionState, Variant, VendorInfo,
} from "./generated/errors.ts";

/** Each server text, the field that carries it and the opt-in that asks for it. */
const FREE_TEXT = [
  ["message", "serverMessage", "includeServerText"],
  ["detail", "serverDetail", "includeServerDetail"],
  ["hint", "serverHint", "includeServerDetail"],
  ["where", "serverWhere", "includeServerDetail"],
] as const;

const OBJECT_NAMES: readonly ObjectName[] = ["schema", "table", "column", "constraint", "dataType"];

/**
 * The server text the caller asked for, with every bound parameter value removed. A value is removed
 * wherever it occurs, so a short one can blank more than itself. redacted says that text was withheld
 * or a value was removed.
 */
function serverText(raw: RawError, ctx: ErrorContext) {
  const values = (ctx.parameters ?? [])
    .filter((v) => v !== "")
    .sort((a, b) => b.length - a.length)
    .map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = values.length === 0 ? undefined : new RegExp(values.join("|"), "g");
  const carried: { serverMessage?: string; serverDetail?: string; serverHint?: string; serverWhere?: string } = {};
  let redacted = false;
  for (const [from, to, option] of FREE_TEXT) {
    const text = raw[from];
    if (text === undefined) continue;
    if ((ctx.call?.[option] ?? ctx.client?.[option]) !== true) {
      redacted = true;
      continue;
    }
    const cleaned = pattern === undefined ? text : text.replace(pattern, "[redacted]");
    redacted ||= cleaned !== text;
    if (cleaned !== "") carried[to] = cleaned;
  }
  return { redacted, carried };
}

const inTransaction = (ctx: ErrorContext): boolean => ctx.tx === "in-tx" || ctx.tx === "failed";

function observedState(ctx: ErrorContext): TransactionState {
  switch (ctx.tx) {
    case "idle": return "none";
    case "in-tx": return "open";
    case "failed": return "failed-open";
    default: return "unknown";
  }
}

const hasSession = (phase: ErrorContext["phase"]): boolean => phase !== "connect" && phase !== "auth";

/** No unsafe retry: an outcome that may have had effects is never retried, and a lost transaction restarts. */
function clampRetry(retry: Retry, outcome: StatementOutcome, ctx: ErrorContext): Retry {
  if (outcome === "unknown" || outcome === "applied" || outcome === "partially-applied") return "never";
  return retry === "safe" && inTransaction(ctx) ? "safe-in-new-transaction" : retry;
}

/** Rules that carry their own match, in the order: exact code, HTTP status, message text, longest prefix. */
function findOwn(table: Table, raw: RawError): Rule | undefined {
  return (
    table.rules.find((r) => r.match.code !== undefined && r.match.code === raw.code) ??
    table.rules.find((r) => r.match.httpStatus !== undefined && r.match.httpStatus === raw.httpStatus) ??
    table.rules.find((r) => r.match.messageIncludes !== undefined && raw.message?.includes(r.match.messageIncludes) === true) ??
    table.rules
      .filter((r) => r.match.prefix !== undefined && typeof raw.code === "string" && raw.code.startsWith(r.match.prefix))
      .sort((a, b) => b.match.prefix!.length - a.match.prefix!.length)[0]
  );
}

/** A numeric extended result code falls back to its primary code; a token falls back to its longest known prefix. */
function findResultCode(table: Table, code: string | number): Rule | undefined {
  if (typeof code === "number") return table.rules.find((r) => r.match.code === code) ?? table.rules.find((r) => r.match.code === (code & 0xff));
  return table.rules
    .filter((r) => r.match.token !== undefined && (code === r.match.token || code.startsWith(`${r.match.token}_`)))
    .sort((a, b) => b.match.token!.length - a.match.token!.length)[0];
}

/** The last token of the message that the table knows exactly, so that no other message text can reach the result. */
function tokenIn(message: string | undefined, table: Table): string | undefined {
  const tokens = message?.match(/(?<!extended: )\bSQLITE_[A-Z]+(?:_[A-Z]+)*/g) ?? [];
  return tokens.filter((t) => table.rules.some((r) => r.match.token === t)).at(-1);
}

function applies(variant: Variant, raw: RawError, ctx: ErrorContext): boolean {
  const { cancelReason, messageIncludes, endpointRole } = variant.when;
  return (
    (cancelReason === undefined || cancelReason === ctx.cancelReason) &&
    (messageIncludes === undefined || raw.message?.includes(messageIncludes) === true) &&
    (endpointRole === undefined || endpointRole === ctx.endpointRole)
  );
}

export function resolveServerError(tables: Readonly<Record<string, Table>>, target: string, raw: RawError, ctx: ErrorContext): DriverErrorShape {
  const table = tables[target];
  if (table === undefined) throw new Error(`no error table for ${target}`);
  const base = table.inherits === undefined ? undefined : tables[table.inherits];

  const fromMessage = raw.code === undefined && table.tokenInMessage === true && base !== undefined ? tokenIn(raw.message, base) : undefined;
  const code = raw.code ?? fromMessage;
  const own = findOwn(table, raw);
  const rule = own ?? (code === undefined ? undefined : findResultCode(base ?? table, code));
  const variant = rule?.variants?.find((v) => applies(v, raw, ctx));

  const errorClass = variant?.class ?? rule?.class ?? "internal";
  const notSent = !ctx.sent || !hasSession(ctx.phase);
  const rejected: StatementOutcome = ctx.phase === "prepare" || ctx.phase === "bind" ? "rejected-no-effects" : "rejected-effects-possible";
  const outcome: StatementOutcome = notSent ? "not-sent" : (variant?.statementOutcome ?? rule?.statementOutcome ?? rejected);
  let transactionState = hasSession(ctx.phase) ? observedState(ctx) : "none";
  if (hasSession(ctx.phase) && inTransaction(ctx) && rule?.transactionState !== undefined) transactionState = rule.transactionState;
  const retry = variant?.retry ?? rule?.retry ?? (notSent && errorClass === "connection" ? "safe" : "never");

  const vendor: VendorInfo | undefined =
    code === undefined
      ? undefined
      : {
          code,
          ...(table.codeKind === "sqlstate" ? { sqlState: String(code) } : raw.sqlState === undefined ? {} : { sqlState: raw.sqlState }),
          ...(raw.routine === undefined ? {} : { routine: raw.routine }),
          ...(raw.file === undefined ? {} : { file: raw.file }),
          ...(raw.line === undefined ? {} : { line: raw.line }),
        };
  const classSource = table.classSource !== undefined && (fromMessage !== undefined || own?.match.messageIncludes !== undefined) ? table.classSource : undefined;
  const replica = variant?.replica;

  const names: { -readonly [name in ObjectName]?: string } = {};
  if (table.objectNames === "server-field") {
    for (const name of OBJECT_NAMES) {
      const value = raw[name];
      if (value !== undefined) names[name] = value;
    }
  }
  const { redacted, carried } = serverText(raw, ctx);

  return {
    class: errorClass,
    phase: ctx.phase,
    statementOutcome: outcome,
    transactionState,
    retry: clampRetry(retry, outcome, ctx),
    ...(vendor === undefined ? {} : { vendor }),
    redacted,
    message: `${target} error${code === undefined ? "" : ` ${code}`}: ${rule?.name ?? "unclassified"}`,
    ...(ctx.batchIndex === undefined ? {} : { batchIndex: ctx.batchIndex }),
    ...(replica === undefined ? {} : { replica }),
    ...(classSource === undefined ? {} : { classSource }),
    ...names,
    ...carried,
  };
}

export function resolveCondition(condition: Condition, ctx: ErrorContext, attempts?: readonly Attempt[]): DriverErrorShape {
  // CP-05: a failed connect always says which hosts were tried and why each one failed.
  if (condition.needsAttempts === true && (attempts === undefined || attempts.length === 0)) {
    throw new Error(`${condition.id} needs at least one attempt`);
  }
  const phase = condition.phase ?? ctx.phase;
  let transactionState = hasSession(phase) ? observedState(ctx) : "none";
  if (hasSession(phase) && inTransaction(ctx) && condition.transactionState !== undefined) transactionState = condition.transactionState;
  return {
    class: condition.class,
    phase,
    statementOutcome: condition.statementOutcome,
    transactionState,
    retry: clampRetry(condition.retry, condition.statementOutcome, ctx),
    redacted: false,
    message: condition.message,
    ...(ctx.batchIndex === undefined ? {} : { batchIndex: ctx.batchIndex }),
    ...(condition.needsAttempts === true && attempts !== undefined ? { attempts } : {}),
  };
}
