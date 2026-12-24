// The embedded SQLite skeleton: ADR 046 (bindings, integer rule, library floor) and ADR 063/064 (open
// pragmas, reset).
import { codecErrorFields, NO_CAPABILITIES, READING_PRAGMAS, sessionStatement } from "../../platform/contracts/index.ts";
import type { CapabilitySet, CodecFailure, EmbeddedCore, EmbeddedEngine, ErrorClass, ErrorFields, LoginFacts, Param, Phase, ResetMode, Result, RowMode, SessionStatement, TransactionState, TxStatus, Field } from "../../platform/contracts/index.ts";
import { Refusal, type Binding, type Executed } from "./binding.ts";

const SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const WIDE = /^\s*(BIGINT|INT8|UNSIGNED BIG INT)\s*$/i;
/** In this order: a busy handler first (ADR 046 decision 12). `journal_mode` is not set by default. */
const PRAGMAS = [
  ["busy_timeout", 5000],
  ["synchronous", 2],
  ["foreign_keys", 1],
] as const;

/** These take a value and change only the database file, which every caller shares anyway. */
const FILE_PRAGMAS = /^(?:user_version|application_id|schema_version|incremental_vacuum|optimize|wal_checkpoint)$/;
/** What a read cannot answer: the value a new handle has. */
const UNREADABLE: Readonly<Record<string, number>> = { case_sensitive_like: 0 };

/**
 * `wal` is written into the database file, and `delete` takes it out again: every caller shares that,
 * so a release leaves it. The other modes (memory, off, persist, truncate) live on one handle only.
 */
const inTheFile = (mode: unknown): boolean => mode === "wal" || mode === "delete";

/**
 * A statement that leaves state on the handle. A PRAGMA with a value counts unless it is known to only
 * read or to change only the file, so an unknown name counts. EXPLAIN does not stop a PRAGMA from being
 * applied.
 */
function changesHandle(sql: string): SessionStatement | undefined {
  const statement = sessionStatement(sql, true);
  if (statement?.kind === "pragma" && (READING_PRAGMAS.test(statement.name) || FILE_PRAGMAS.test(statement.name))) return undefined;
  return statement;
}

async function binding(path: string): Promise<Binding> {
  let load: (path: string) => Binding;
  try {
    load = (await import("./bun.ts")).open;
  } catch {
    load = (await import("./node.ts")).open;
  }
  return load(path);
}

/** The WAL-reset fix (ADR 046 decision 12). */
export function supported(version: string): boolean {
  const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number);
  if (major !== 3) return major > 3;
  return minor > 51 || (minor === 51 && patch >= 3) || (minor === 50 && patch >= 7) || (minor === 44 && patch >= 6);
}

function cell(value: unknown, declared: string | null | undefined, mode: RowMode, column: number): unknown {
  if (mode === "raw") return value === null || typeof value === "string" || value instanceof Uint8Array ? value : String(value);
  if (typeof value !== "bigint") return value;
  if (declared != null && WIDE.test(declared)) return value;
  if (value > SAFE || value < -SAFE) throw { kind: "codec", direction: "decode", index: column, type: "INTEGER", reason: "an integer beyond 2^53-1 in a column not declared BIGINT" } satisfies CodecFailure;
  return Number(value);
}

function toResult(x: Executed, mode: RowMode): Result {
  const fields: Field[] = x.names.map((name, i) => ({ name, typeId: x.declared[i] ?? "", format: "text", flags: 0 }));
  if (x.rows === null) return { fields, rows: [], affectedRows: x.changes };
  const rows = x.rows.map((values) => {
    if (mode !== "object") return values.map((v, i) => cell(v, x.declared[i], mode, i));
    return Object.fromEntries(values.map((v, i) => [x.names[i] as string, cell(v, x.declared[i], mode, i)]));
  });
  return { fields, rows, affectedRows: null };
}

export interface SqliteOptions {
  /** Default: a database in memory. */
  readonly path?: string;
}

/** Checked here: the binding's own message quotes a value it cannot bind. */
function bindable(p: Param, i: number): unknown {
  if (p === null || typeof p === "string" || typeof p === "number" || p instanceof Uint8Array) return p;
  if (typeof p === "boolean") return Number(p);
  const reason = typeof p !== "bigint" ? "a parameter must be a primitive, bytes or null" : BigInt.asIntN(64, p) !== p ? "an integer outside the 64-bit range" : undefined;
  if (reason === undefined) return p;
  throw { kind: "codec", direction: "encode", index: i + 1, type: typeof p, reason } satisfies CodecFailure;
}

class SqliteCore implements EmbeddedCore {
  private db!: Binding;
  /** What each PRAGMA held had before a holder gave it a value, for the next reset. */
  private readonly written = new Map<string, string>();
  constructor(private readonly path: string) {}

  async open(): Promise<LoginFacts> {
    this.db = await binding(this.path);
    const version = String(this.db.execute("select sqlite_version()", []).rows?.[0]?.[0]);
    if (!supported(version)) {
      this.db.close();
      throw new Refusal(`SQLite ${version} is refused: 3.51.3 or later, 3.50.7+ or 3.44.6+ is needed`);
    }
    this.configure();
    return { version, params: {} };
  }

  private configure(): void {
    for (const [name, value] of PRAGMAS) {
      this.db.execute(`PRAGMA ${name}=${value}`, []);
      const now = this.db.execute(`PRAGMA ${name}`, []).rows?.[0]?.[0];
      if (Number(now) !== value) throw new Refusal(`PRAGMA ${name} did not take the value ${value}`);
    }
  }

  execute(sql: string, params: readonly Param[], mode: RowMode): Result {
    const bound = params.map(bindable);
    const statement = changesHandle(sql);
    if (statement?.kind === "pragma") this.remember(statement);
    return toResult(this.db.execute(sql, bound), mode);
  }

  private remember({ schema, name }: Extract<SessionStatement, { kind: "pragma" }>): void {
    // An attached database is detached by the reset.
    if ((schema !== undefined && schema !== "main" && schema !== "temp") || !/^\w+$/.test(name)) return;
    const key = schema === "temp" ? `temp.${name}` : name;
    const journal = name === "journal_mode";
    if (this.written.has(key) && !journal) return;
    const value = this.db.execute(`PRAGMA ${key}`, []).rows?.[0]?.[0] ?? UNREADABLE[name];
    // The journal mode to return to is the last one the file itself had, not an earlier one.
    if (this.written.has(key) && !inTheFile(value)) return;
    if (value !== undefined && value !== null) this.written.set(key, typeof value === "string" ? `'${value.replaceAll("'", "''")}'` : String(value));
  }

  private restore(): void {
    if (this.written.size === 0) return;
    // Journal mode last: a `query_only` or a lock that is still on could stop it.
    const last = ([key]: [string, string]): number => Number(key.endsWith("journal_mode"));
    for (const [key, value] of [...this.written].sort((a, b) => last(a) - last(b))) {
      if (key.endsWith("journal_mode") && inTheFile(this.db.execute(`PRAGMA ${key}`, []).rows?.[0]?.[0])) continue;
      this.db.execute(`PRAGMA ${key}=${value}`, []);
      // An exclusive lock is let go only by the next read of the file.
      if (key.endsWith("locking_mode")) this.db.execute("select 1 from sqlite_master limit 1", []);
    }
    this.written.clear();
  }

  txStatus(): TxStatus {
    return this.db.inTransaction() ? "in-transaction" : "idle";
  }

  reset(reset: ResetMode): void {
    if (this.db.inTransaction()) this.db.execute("ROLLBACK", []);
    if (reset === "none") return;
    // First: a `query_only` left on would stop the steps below.
    this.restore();
    const quoted = (name: unknown): string => `"${String(name).replaceAll('"', '""')}"`;
    for (const [, name] of this.db.execute("PRAGMA database_list", []).rows ?? []) {
      if (name !== "main" && name !== "temp") this.db.execute(`DETACH ${quoted(name)}`, []);
    }
    const temps = this.db.execute("select type, name from sqlite_temp_master where type in ('trigger','view','table') and name not like 'sqlite_%' order by type = 'table'", []);
    for (const [type, name] of temps.rows ?? []) this.db.execute(`DROP ${String(type)} IF EXISTS temp.${quoted(name)}`, []);
    this.configure();
  }

  close(): void {
    this.db.close();
  }
}

const CAPABILITIES: CapabilitySet = Object.freeze({ ...NO_CAPABILITIES, interactiveTransactions: true, rawCells: true, int64: "bigint", implicitCommitDetection: "full", queryResult: "combined" });

/** The primary result code from the binding's error, never its message text. */
function mapError(raw: unknown, context: { readonly phase: Phase; readonly tx: TxStatus }): ErrorFields {
  const transactionState: TransactionState = context.tx === "in-transaction" ? "open" : "none";
  if ((raw as CodecFailure).kind === "codec") return codecErrorFields("sqlite", raw as CodecFailure, context.phase, transactionState);
  const e = raw as { errno?: number; errcode?: number };
  const number = e.errcode ?? e.errno;
  const primary = number === undefined ? undefined : number & 0xff;
  const cls: ErrorClass = primary === 19 ? "constraint" : primary === 5 || primary === 6 ? "timeout" : primary === 1 ? "syntax" : raw instanceof RangeError || raw instanceof TypeError || primary === 20 ? "data" : "internal";
  return {
    class: cls,
    phase: context.phase,
    statementOutcome: context.phase === "connect" ? "not-sent" : "rejected-effects-possible",
    transactionState,
    retry: "never",
    redacted: !(raw instanceof Refusal),
    ...(number === undefined ? {} : { vendor: { code: number } }),
    message: raw instanceof Refusal ? raw.message : `sqlite ${number ?? "?"} ${cls}`,
  };
}

/** DDL is transactional here: a failure that ends a transaction rolled it back (ON CONFLICT ROLLBACK, a full disk). */
function transactionEnd(sql: string, failure: unknown): TransactionState {
  if (failure !== undefined) return "rolled-back";
  const word = /^\s*(\w+)/.exec(sql)?.[1]?.toLowerCase();
  return word === "rollback" ? "rolled-back" : word === "commit" || word === "end" ? "committed" : "unknown";
}

export function sqliteEngine(options: SqliteOptions = {}): EmbeddedEngine {
  return {
    id: "sqlite",
    class: "embedded",
    contractVersion: "0.1.0",
    transactions: { begin: "BEGIN IMMEDIATE", commit: "COMMIT", rollback: "ROLLBACK" },
    newCore: () => new SqliteCore(options.path ?? ":memory:"),
    capabilities: () => CAPABILITIES,
    pooler: () => null,
    refusedOnPooled: (sql) => (changesHandle(sql) === undefined ? undefined : "session-statement-on-pooled-query"),
    mapError,
    transactionEnd,
  };
}
