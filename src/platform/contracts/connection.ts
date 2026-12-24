import type { CapabilitySet } from "./capabilities.ts";
import type { CommitOutcome, CommitToken } from "./errors.ts";
import type { Param, Result, RowMode } from "./values.ts";

/** A connection moves forward only. It never goes back to `ready` from `broken` or `closed`. */
export type ConnectionState = "connecting" | "ready" | "broken" | "closed";

/** Taken from the server's replies, never from the SQL text (backlog TX-02). */
export type TxStatus = "idle" | "in-transaction" | "failed" | "unknown";

export type PoolerMode = "direct" | "session" | "transaction" | "statement" | "unknown";

/** What the caller declares about the endpoint. A declaration can only restrict (ADR 051). */
export interface EndpointProfile {
  readonly pooler?: string;
  readonly mode?: Exclude<PoolerMode, "unknown">;
}

/** The longest server-chosen string the driver keeps. */
export const MAX_SERVER_TEXT = 256;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** True for a server-chosen string the driver may keep: bounded and free of control characters (ADR 068). */
export const isServerText = (text: string): boolean => text.length <= MAX_SERVER_TEXT && !CONTROL.test(text);

export interface ServerInfo {
  readonly version: string;
  /** The pooler that the caller declared or the login named, or null. */
  readonly pooler: string | null;
  readonly poolerMode: PoolerMode;
}

/**
 * What `cancel()` found. `canceled` and `completed` are the target's real outcome. `detached`: the
 * caller was released with an AbortError and the server was not asked. `not-sent`: the statement never
 * left. `idle`: nothing was running.
 */
export type CancelOutcome = "canceled" | "completed" | "detached" | "not-sent" | "idle";

export interface QueryOptions {
  readonly rows?: RowMode;
  readonly signal?: AbortSignal;
}

export interface Queryable {
  query(sql: string, params?: readonly Param[], options?: QueryOptions): Promise<Result>;
}

export type ResetMode = "all" | "none";

export interface TransactionOptions {
  /**
   * Capture what a lookup needs, so that a lost COMMIT carries a token for `resolveOutcome`. Refused
   * with `unsupported-capability` where the engine has no lookup. Off by default (ADR 067).
   */
  readonly verifiableCommit?: boolean;
  /**
   * Ends `transaction()`'s own waits: for a connection, BEGIN, COMMIT and ROLLBACK (ADR 075). Before
   * COMMIT is sent it rejects with `AbortError` and nothing is committed; after that, never a plain
   * abort: `CommitOutcomeUnknownError`, or the answer where one had arrived. A statement of the callback
   * takes its own signal: this one cancels none of them, and once it has fired none is sent.
   */
  readonly signal?: AbortSignal;
}

/** What the server says of the statement in flight, asked over a second connection (FS-22). */
export type InFlightState = "running" | "gone" | "unknown";

/**
 * A connection taken from the pool. The handle keeps the generation it was given: after `release` or
 * `discard`, every call fails with the condition `handle-released` and sends nothing (ADR 064).
 */
export interface Connection extends Queryable {
  readonly state: ConnectionState;
  /**
   * The server's status, never a guess. It holds also after a transaction begun by hand with BEGIN: when
   * the server ended it (a deadlock victim, a DDL statement of MySQL or MariaDB) it reads `idle`, and
   * later statements run as autocommit. Only `transaction()` refuses them.
   */
  readonly txStatus: TxStatus;
  readonly serverInfo: ServerInfo;
  readonly capabilities: CapabilitySet;
  /** Stops the oldest unanswered statement of this connection. */
  cancel(): Promise<CancelOutcome>;
  transaction<T>(work: (tx: Queryable) => Promise<T>, options?: TransactionOptions): Promise<T>;
  /** `all` (default) resets the session; `none` keeps it. Both roll back an open transaction. */
  release(options?: { readonly reset?: ResetMode }): void;
  /** Closes the connection instead of returning it. */
  discard(): void;
  /**
   * Asks over a second connection whether the statement in flight still runs (ADR 067). `unknown` where
   * the engine has no check, a pooler is in the way or the second connection fails.
   */
  probeInFlight(): Promise<InFlightState>;
}

export interface PoolStats {
  readonly size: number;
  readonly idle: number;
  readonly busy: number;
  readonly connecting: number;
  /** Callers waiting for admission or for a connection. */
  readonly waiting: number;
}

export interface Pool extends Queryable {
  connect(options?: { readonly signal?: AbortSignal }): Promise<Connection>;
  /** Commit on return, rollback on throw. The connection is released in either case. */
  transaction<T>(work: (tx: Queryable) => Promise<T>, options?: TransactionOptions): Promise<T>;
  /** Asks the server what became of a transaction whose COMMIT was lost. Never rejects. */
  resolveOutcome(token: CommitToken): Promise<CommitOutcome>;
  stats(): PoolStats;
  /** Refuses every waiter, waits for busy connections up to `timeoutMs`, then closes all. */
  close(timeoutMs?: number): Promise<void>;
}

export interface PoolOptions {
  readonly max?: number;
  /** Milliseconds in the admission queue. Default 30,000; `false` waits until aborted or closed. */
  readonly queueTimeoutMs?: number | false;
  /** TCP connect and login together. Default 10,000. */
  readonly connectTimeoutMs?: number;
  /** A connection idle for longer is pinged before use. Default 30,000; `false` turns it off. */
  readonly pingAfterIdleMs?: number | false;
  readonly pingTimeoutMs?: number;
  /**
   * A statement with no byte from the server for this long is checked over a second connection, and the
   * connection is discarded only when the server says it no longer runs it. Not a statement timeout.
   * Default 30,000; `false` turns it off.
   */
  readonly suspectAfterMs?: number | false;
  /**
   * How long a cancel request may take before the connection is discarded, and how long the ROLLBACK of
   * a `transaction()` whose signal has fired is waited for. Default 10,000.
   */
  readonly cancelTimeoutMs?: number;
  readonly endpointProfile?: EndpointProfile;
}

/**
 * Design only (ADR 064, P11-T02): a connection of its own for notifications, never one of the pool.
 * It needs a direct or session endpoint and is refused behind a transaction pooler. It never reconnects
 * without saying so: `gap` is called once for every interval in which notifications may be lost.
 */
export interface ListenConnection {
  listen(channel: string, onNotify: (payload: string, channel: string) => void): Promise<void>;
  unlisten(channel: string): Promise<void>;
  onGap(handler: (reason: unknown) => void): void;
  /** Settles when the listener stops for good: closed by the caller, or the reconnect gave up. */
  readonly closed: Promise<void>;
  close(): Promise<void>;
}

export interface ListenOptions {
  /** A direct endpoint, where the pool's own endpoint is a pooler. */
  readonly endpoint?: { readonly host: string; readonly port: number };
  /** Ping interval that finds a silent link. */
  readonly heartbeatMs?: number;
  readonly signal?: AbortSignal;
}
