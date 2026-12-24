// What a subject and its host give the runner (ADR 072). An adapter translates and never repairs: a
// wrong value, a lost error field or a badly reused connection goes through as the driver left it.

export type Engine = "postgres" | "mysql" | "mariadb" | "sqlite";

/** Where the database is. `host`, `port`, `user` and `database` for a server, `path` for SQLite. */
export interface Target {
  readonly engine: Engine;
  readonly host?: string;
  readonly port?: number;
  readonly user?: string;
  readonly database?: string;
  readonly path?: string;
}

/** A part of the interface that a driver may not have. */
export type Part =
  | "pool"
  | "held-connection"
  | "reset-modes"
  | "transaction"
  | "transaction-handle"
  | "parameters"
  | "array-rows"
  | "raw-rows"
  | "signal"
  | "tx-status"
  | "cancel"
  | "stats"
  | "resolve-outcome"
  | "queue-timeout"
  | "connect-timeout"
  | "ping-after-idle"
  | "max-message-bytes"
  | "suspect-check";

export interface OpenOptions {
  /** The most connections the driver may open. */
  readonly max: number;
  readonly queueTimeoutMs?: number | false;
  readonly connectTimeoutMs?: number;
  readonly pingAfterIdleMs?: number;
  readonly maxMessageBytes?: number;
  readonly suspectAfterMs?: number;
}

export type Param = string | number | bigint | boolean | null | Uint8Array;

export interface CallOptions {
  /** Absent: the driver's default row. */
  readonly rows?: "array" | "raw";
  readonly signal?: AbortSignal;
}

export interface FieldSeen {
  readonly name: string;
  readonly typeId?: unknown;
  readonly format?: unknown;
}

/** What a statement gave, as the driver shaped it. */
export interface Rows {
  readonly rows: readonly unknown[];
  readonly fields?: readonly FieldSeen[] | undefined;
}

export interface SubjectQueryable {
  query(sql: string, params?: readonly Param[], options?: CallOptions): Promise<Rows>;
}

export interface SubjectConnection extends SubjectQueryable {
  release(options?: { readonly reset: "all" | "none" }): unknown;
  /** `idle`, `in-transaction`, `failed` or `unknown`, as the driver says. */
  txStatus?(): string;
  /** What the driver answers: `canceled`, `completed`, `detached`, `not-sent` or `idle`. */
  cancel?(): Promise<string>;
}

export interface SubjectPool extends SubjectQueryable {
  connect?(): Promise<SubjectConnection>;
  /** The driver's own callback transaction. An adapter never builds one from BEGIN and COMMIT. */
  transaction?(work: (tx: SubjectQueryable) => unknown, options?: { readonly verifiableCommit?: boolean }): Promise<unknown>;
  stats?(): Readonly<Record<string, number>>;
  resolveOutcome?(token: unknown): Promise<string>;
  close(): unknown;
}

/** A failure as the driver reports it. A field the driver does not have stays absent. */
export interface Failure {
  readonly name: string;
  readonly message: string;
  readonly hasCause: boolean;
  readonly class?: string | undefined;
  readonly condition?: string | undefined;
  readonly phase?: string | undefined;
  readonly statementOutcome?: string | undefined;
  readonly transactionState?: string | undefined;
  readonly retry?: string | undefined;
  readonly code?: string | number | undefined;
  readonly token?: unknown;
}

export interface Subject {
  readonly driver: string;
  readonly version: string;
  /** Every driver option the adapter sets beyond the address and the pool size, and why. */
  readonly options: readonly { readonly option: string; readonly why: string }[];
  /** The parts the driver does not have, each with the reason. A part that is not named is offered. */
  readonly notOffered: Readonly<Partial<Record<Part, string>>>;
  /** `sync`: the driver's transaction callback must be synchronous, and `tx.query` has run when it returns. */
  readonly transactionCallback?: "sync";
  open(target: Target, options: OpenOptions): Promise<SubjectPool>;
  failure(error: unknown): Failure;
}

/** A second client that is not the subject. What a check claims about the database is read through it. */
export interface Monitor {
  readonly client: string;
  /** Rows as arrays. */
  run(sql: string): Promise<readonly (readonly unknown[])[]>;
  close(): unknown;
}

/** A TCP relay in front of a server: faults made outside the driver, on the wire it cannot see past. */
export interface Relay {
  /** The server's address, replaced by the relay's. */
  readonly target: Target;
  /** Connections open now stop carrying bytes. Later ones pass. */
  freeze(): void;
  /** New connections are accepted and never answered. */
  silent(): void;
  /** The next connection that has received this many more bytes from the server is closed. Once. */
  cutAfter(serverBytes: number): void;
  /** When a client sends this text, it reaches the server and the connection to the client closes. Once. */
  cutAtClientText(text: string): void;
  close(): unknown;
}

export interface Host {
  readonly runtime: string;
  monitor(target: Target): Promise<Monitor>;
  relay(target: Target): Promise<Relay>;
  /** Errors that reached the process unhandled since the last call. */
  unhandled(): readonly unknown[];
}
