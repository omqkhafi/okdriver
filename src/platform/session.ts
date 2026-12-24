// What the pool and the client need from a session, wire or embedded.
import type { CancelOutcome, CapabilitySet, ConnectionState, InFlightState, Param, ResetMode, Result, RowMode, ServerInfo, ServiceStatement, TxStatus, Bytes } from "./contracts/index.ts";

export const NO_PARAMS: readonly Param[] = Object.freeze([]);

/**
 * Backends that a pooler shares between clients, or a pooler whose mode nobody stated. There a release
 * only ends the transaction, and a held connection refuses session state (ADR 064).
 */
export function sharedBackends({ poolerMode, pooler }: ServerInfo): boolean {
  return poolerMode === "transaction" || poolerMode === "statement" || (poolerMode === "unknown" && pooler !== null);
}

/**
 * What a request of `run` or `batch` asks for. The statements of a batch hold parameter values, so they
 * are in a `#` field and leave it once (ADR 068).
 */
export class ServiceCall {
  #statements: readonly ServiceStatement[] | undefined;
  constructor(statements?: readonly ServiceStatement[]) {
    this.#statements = statements;
  }
  /** Undefined for `run`. */
  take(): readonly ServiceStatement[] | undefined {
    const statements = this.#statements;
    this.#statements = undefined;
    return statements;
  }
}

/** One statement on its way. The session calls exactly one of `done` and `fail`. */
export interface Request {
  readonly sql: string;
  /**
   * The parameter values, asked for once, when the statement is encoded or executed: the request drops
   * them as it gives them (ADR 068 decision 9).
   */
  takeParams(): readonly Param[];
  readonly mode: RowMode;
  readonly signal: AbortSignal | undefined;
  /** The wire form. Absent for a statement: the session asks the core for `query`. */
  readonly bytes?: Bytes | undefined;
  /** `run` or `batch` of a service session. Absent for a query. */
  readonly call?: ServiceCall | undefined;
  done(result: Result): void;
  fail(error: unknown): void;
  /** Releases the caller now; the answer, when it comes, is discarded (`done` or `fail` still follow). */
  detach(error: unknown): void;
}

export interface Session {
  readonly state: ConnectionState;
  readonly txStatus: TxStatus;
  /** `WireCore.restarts`. */
  readonly restarts?: number | undefined;
  /** `WireCore.endedAs`. */
  readonly endedAs?: "committed" | "rolled-back" | undefined;
  readonly serverInfo: ServerInfo;
  readonly capabilities: CapabilitySet;
  /** Raised by each release. A handle keeps the number it was given (ADR 064). */
  generation: number;
  /** When the session last became idle, on the pool's monotonic millisecond clock. */
  idleSince: number;
  /** Set by the pool. Called once, when the session breaks. */
  onBroken: (() => void) | undefined;
  /** `WireCore.reusable`. */
  reusable?(held: boolean): boolean;
  send(request: Request): void;
  /** `target` absent: the oldest unanswered statement. */
  cancel(target?: Request): Promise<CancelOutcome>;
  /**
   * The release flight, written behind every statement already sent. `ending`: the caller has just
   * written COMMIT or ROLLBACK. `held`: a caller had the connection. `done(false)` means that the session
   * must not be pooled.
   */
  settle(reset: ResetMode, ending: boolean, done: (reusable: boolean) => void, held?: boolean): void;
  ping(timeoutMs: number, done: (alive: boolean) => void): void;
  /** Absent where there is no server to ask. */
  probe?(): Promise<InFlightState>;
  close(): void;
}
