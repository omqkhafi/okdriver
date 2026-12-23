// The caller's surface. On `pool.query` one object is the admission waiter, the pool waiter and the
// request in flight, and the caller's promise is the only one (FS-01c rule 4).
import type { CancelOutcome, CapabilitySet, CommitOutcome, CommitToken, Connection, ConnectionState, EngineDescriptor, InFlightState, Param, Pool, PoolStats, Queryable, QueryOptions, ResetMode, Result, RowMode, ServerInfo, TransactionOptions, TxStatus } from "./contracts/index.ts";
import { CommitOutcomeUnknownError, DriverError } from "./contracts/index.ts";
import type { ConnectionPool, SessionWaiter } from "./connection-pool.ts";
import type { Admission, Coordinator } from "./coordinator.ts";
import { closed, CONDITIONS, fail } from "./failures.ts";
import type { Request, Session } from "./session.ts";
import { unwatch, watch, type Abortable } from "./signals.ts";

const NONE: readonly Param[] = Object.freeze([]);
const ARRAY: QueryOptions = Object.freeze({ rows: "array" });
/** How long `resolveOutcome` waits between lookups while the server still works on the transaction. */
const PENDING_DELAYS_MS = [50, 100, 200, 400, 800] as const;

/** After COMMIT was written, is what it did unknown? A rejection by the server is an answer. */
function lost(error: unknown): error is DriverError {
  if (!(error instanceof DriverError) || error.statementOutcome === "not-sent") return false;
  return error.statementOutcome === "unknown" || error.class === "connection" || error.class === "protocol";
}

type Resolve = (result: Result | Promise<Result>) => void;
type Reject = (error: unknown) => void;

/** One executor for every query: a closure per call would be a second object beside the promise's own. */
let resolveOf!: Resolve;
let rejectOf!: Reject;
const keep = (resolve: Resolve, reject: Reject): void => {
  resolveOf = resolve;
  rejectOf = reject;
};

/**
 * `pool.query`: admit, acquire, send; on the answer settle, release the session, release the slot.
 * Its size is part of the allocation budget, so it holds no field that another one can stand for: only
 * `resolve` is kept, and a failure resolves with a rejected promise.
 */
class PoolQuery implements Request, Abortable {
  /** undefined: not admitted. null: admitted, no session yet. */
  private session: Session | null | undefined = undefined;

  constructor(
    private readonly pool: DriverPool,
    readonly sql: string,
    readonly params: readonly Param[],
    /** undefined once the caller is detached. */
    private resolve: Resolve | undefined,
  ) {}

  // What `OptionedPoolQuery` overrides: a call without options carries no field for them.
  get mode(): RowMode {
    return "object";
  }

  get signal(): AbortSignal | undefined {
    return undefined;
  }

  private reject(error: unknown): void {
    this.resolve?.(Promise.reject(error));
  }

  /** First with nothing (admitted), then with the session. */
  granted(session?: Session): void {
    if (session === undefined) {
      this.session = null;
      return this.pool.connections.acquire(this as SessionWaiter);
    }
    this.session = session;
    if (this.signal?.aborted === true) return this.fail(fail("abort-while-queued"));
    session.send(this);
  }

  /** Refused while queued: the slot, if one was taken, goes back. */
  refused(error: unknown): void {
    if (this.signal !== undefined) unwatch(this.signal, this);
    if (this.session === null) this.pool.coordinator.release();
    this.reject(error);
  }

  aborted(): void {
    if (this.session !== undefined && this.session !== null) return void this.session.cancel(this);
    // Not queued means that a ping is on its way: `granted` sees the aborted signal.
    if (this.session === null ? this.pool.connections.remove(this as SessionWaiter) : this.pool.coordinator.remove(this as Admission)) {
      this.refused(fail("abort-while-queued"));
    }
  }

  done(result: Result): void {
    this.resolve?.(result);
    this.finish();
  }

  fail(error: unknown): void {
    this.reject(error);
    this.finish();
  }

  detach(error: unknown): void {
    this.reject(error);
    this.resolve = undefined;
  }

  private finish(): void {
    if (this.signal !== undefined) unwatch(this.signal, this);
    const s = this.session as Session;
    const { connections, coordinator } = this.pool;
    // A statement that opened a transaction never hands it to the next caller.
    if (s.state === "ready" && s.txStatus !== "idle") {
      return this.pool.rollBack(s);
    }
    connections.release(s);
    coordinator.release();
  }
}

class OptionedPoolQuery extends PoolQuery {
  constructor(
    pool: DriverPool,
    sql: string,
    params: readonly Param[],
    private readonly options: QueryOptions,
    resolve: Resolve,
  ) {
    super(pool, sql, params, resolve);
  }

  override get mode(): RowMode {
    return this.options.rows ?? "object";
  }

  override get signal(): AbortSignal | undefined {
    return this.options.signal;
  }
}

/** A statement on a held session. */
class HeldQuery implements Request, Abortable {
  private detached = false;
  constructor(
    private readonly session: Session,
    readonly sql: string,
    readonly params: readonly Param[],
    readonly mode: RowMode,
    readonly signal: AbortSignal | undefined,
    private readonly resolve: Resolve,
    private readonly reject: Reject,
  ) {}
  aborted(): void {
    void this.session.cancel(this);
  }
  done(result: Result): void {
    if (this.signal !== undefined) unwatch(this.signal, this);
    if (!this.detached) this.resolve(result);
  }
  fail(error: unknown): void {
    if (this.signal !== undefined) unwatch(this.signal, this);
    if (!this.detached) this.reject(error);
  }
  detach(error: unknown): void {
    if (this.detached) return;
    this.detached = true;
    this.reject(error);
  }
}

function run(session: Session, sql: string, params: readonly Param[] = NONE, options?: QueryOptions): Promise<Result> {
  const signal = options?.signal;
  if (signal?.aborted === true) return Promise.reject(fail("abort-before-send"));
  const promise = new Promise<Result>(keep);
  const reject = rejectOf;
  try {
    const q = new HeldQuery(session, sql, params, options?.rows ?? "object", signal, resolveOf, reject);
    if (signal !== undefined) watch(signal, q);
    session.send(q);
  } catch (error) {
    reject(error);
  }
  return promise;
}

/** The handle of one checkout. The next holder of the session gets another handle and another number. */
class Handle implements Connection {
  private readonly generation: number;

  constructor(
    private readonly pool: DriverPool,
    private readonly session: Session,
  ) {
    this.generation = session.generation;
  }

  private get released(): boolean {
    return this.session.generation !== this.generation;
  }

  private check(): void {
    if (this.released) throw fail("handle-released");
  }

  get state(): ConnectionState {
    return this.released ? "closed" : this.session.state;
  }
  get txStatus(): TxStatus {
    this.check();
    return this.session.txStatus;
  }
  get serverInfo(): ServerInfo {
    this.check();
    return this.session.serverInfo;
  }
  get capabilities(): CapabilitySet {
    this.check();
    return this.session.capabilities;
  }

  query(sql: string, params?: readonly Param[], options?: QueryOptions): Promise<Result> {
    if (this.released) return Promise.reject(fail("handle-released"));
    return run(this.session, sql, params, options);
  }

  cancel(): Promise<CancelOutcome> {
    if (this.released) return Promise.reject(fail("handle-released"));
    return this.session.cancel();
  }

  probeInFlight(): Promise<InFlightState> {
    if (this.released) return Promise.reject(fail("handle-released"));
    return this.session.probe?.() ?? Promise.resolve("unknown");
  }

  transaction<T>(work: (tx: Queryable) => Promise<T>, options?: TransactionOptions): Promise<T> {
    return this.transact(work, false, options);
  }

  /** `release`: this handle is given back in the same flight as COMMIT or ROLLBACK (ADR 064). */
  async transact<T>(work: (tx: Queryable) => Promise<T>, release: boolean, options?: TransactionOptions): Promise<T> {
    this.check();
    const probe = options?.verifiableCommit === true ? this.pool.engine.commitProbe : undefined;
    if (options?.verifiableCommit === true && probe === undefined) throw fail("unsupported-capability");
    let token: CommitToken | undefined;
    const { begin, commit, rollback } = this.pool.transactions;
    let open = true;
    // The end of the transaction is the last thing this object writes (CX-03): a statement asked for
    // later is refused, and one asked for earlier was written earlier.
    const tx: Queryable = {
      query: (sql, params, options) => (open && !this.released ? run(this.session, sql, params, options) : Promise.reject(fail("handle-released"))),
    };
    const end = (sql: string): Promise<Result> => {
      open = false;
      const answered = run(this.session, sql);
      if (release) this.release({ reset: "all" }, true);
      return answered;
    };
    let value: T;
    try {
      const begun = run(this.session, begin);
      // Behind BEGIN in the same flight: the id costs no round trip (ADR 049).
      const captured = probe === undefined ? undefined : run(this.session, probe.capture, NONE, ARRAY);
      captured?.catch(() => {});
      await begun;
      if (captured !== undefined) token = Object.freeze({ engine: this.pool.engine.id, id: String(((await captured).rows[0] as unknown[])[0]) });
      value = await work(tx);
    } catch (error) {
      // The caller's error is the one to report; a failed rollback leaves the session unpooled.
      if (!this.released) await end(rollback).catch(() => {});
      throw error;
    }
    this.check();
    if (this.session.txStatus === "failed") {
      await end(rollback).catch(() => {});
      throw new DriverError({ class: "internal", phase: "commit", statementOutcome: "rejected-no-effects", transactionState: "rolled-back", retry: "caller-decides", redacted: false, message: "a statement failed inside the transaction; it was rolled back, not committed" });
    }
    try {
      await end(commit);
    } catch (error) {
      if (!lost(error)) throw error;
      throw new CommitOutcomeUnknownError({ ...CONDITIONS["commit-outcome-unknown"], redacted: false, condition: "commit-outcome-unknown", vendor: error.vendor }, token);
    }
    return value;
  }

  release(options?: { readonly reset?: ResetMode }, ending = false): void {
    this.check();
    const s = this.session;
    s.generation++;
    s.settle(options?.reset ?? "all", ending, (reusable) => {
      if (reusable) this.pool.connections.release(s);
      else this.pool.connections.discard(s);
      this.pool.coordinator.release();
    });
  }

  discard(): void {
    this.check();
    this.session.generation++;
    this.pool.connections.discard(this.session);
    this.pool.coordinator.release();
  }
}

export class DriverPool implements Pool {
  private closing = false;
  readonly transactions: EngineDescriptor["transactions"];

  constructor(
    readonly engine: EngineDescriptor,
    readonly connections: ConnectionPool,
    readonly coordinator: Coordinator,
  ) {
    this.transactions = engine.transactions;
  }

  /** Ends the transaction a pooled query left open, then gives the session and the slot back. */
  rollBack(s: Session): void {
    s.settle("none", false, (reusable) => {
      if (reusable) this.connections.release(s);
      else this.connections.discard(s);
      this.coordinator.release();
    });
  }

  query(sql: string, params: readonly Param[] = NONE, options?: QueryOptions): Promise<Result> {
    const signal = options?.signal;
    if (this.closing) return Promise.reject(closed());
    if (signal?.aborted === true) return Promise.reject(fail("abort-before-send"));
    const refused = this.engine.refusedOnPooled?.(sql);
    if (refused !== undefined) return Promise.reject(fail(refused));
    const promise = new Promise<Result>(keep);
    const reject = rejectOf;
    try {
      const q = options === undefined ? new PoolQuery(this, sql, params, resolveOf) : new OptionedPoolQuery(this, sql, params, options, resolveOf);
      if (signal !== undefined) watch(signal, q);
      this.coordinator.admit(q as Admission);
    } catch (error) {
      reject(error);
    }
    return promise;
  }

  connect(options?: { readonly signal?: AbortSignal }): Promise<Connection> {
    const signal = options?.signal;
    return new Promise((resolve, reject) => {
      if (this.closing) return reject(closed());
      if (signal?.aborted === true) return reject(fail("abort-before-send"));
      let admitted = false;
      const waiter: Admission & SessionWaiter & Abortable = {
        granted: (session?: Session) => {
          if (session === undefined) {
            admitted = true;
            return this.connections.acquire(waiter);
          }
          if (signal !== undefined) unwatch(signal, waiter);
          if (signal?.aborted === true) {
            this.connections.release(session);
            this.coordinator.release();
            return reject(fail("abort-while-queued"));
          }
          resolve(new Handle(this, session));
        },
        refused: (error) => {
          if (signal !== undefined) unwatch(signal, waiter);
          if (admitted) this.coordinator.release();
          reject(error);
        },
        aborted: () => {
          if (admitted ? this.connections.remove(waiter) : this.coordinator.remove(waiter)) waiter.refused(fail("abort-while-queued"));
        },
      };
      if (signal !== undefined) watch(signal, waiter);
      this.coordinator.admit(waiter);
    });
  }

  /** A lookup on a connection of the pool. Never rejects: what cannot be told is `unknown`. */
  async resolveOutcome(token: CommitToken): Promise<CommitOutcome> {
    const probe = this.engine.commitProbe;
    if (probe === undefined || token.engine !== this.engine.id) return "unknown";
    try {
      const { sql, params } = probe.lookup(token.id);
      for (let attempt = 0; ; attempt++) {
        const verdict = probe.verdict((await this.query(sql, params, ARRAY)).rows);
        if (verdict !== "pending") return verdict;
        const delay = PENDING_DELAYS_MS[attempt];
        if (delay === undefined) return "unknown";
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    } catch {
      return "unknown";
    }
  }

  async transaction<T>(work: (tx: Queryable) => Promise<T>, options?: TransactionOptions): Promise<T> {
    const handle = (await this.connect()) as Handle;
    try {
      return await handle.transact(work, true, options);
    } finally {
      // Not given back with COMMIT or ROLLBACK: BEGIN itself failed.
      if (handle.state !== "closed") handle.release();
    }
  }

  stats(): PoolStats {
    const c = this.connections.counts;
    return { ...c, waiting: c.waiting + this.coordinator.queued };
  }

  async close(timeoutMs = 5000): Promise<void> {
    this.closing = true;
    this.coordinator.refuseAll(closed);
    await this.connections.drain(timeoutMs);
  }
}
