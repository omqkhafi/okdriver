// The caller's surface. On `pool.query` one object is the admission waiter, the pool waiter and the
// request in flight, and the caller's promise is the only one (FS-01c rule 4).
import type { Effects, ErrorFields, ServiceEngine, ServicePool, CancelOutcome, CapabilitySet, CommitOutcome, CommitToken, Connection, ConnectionState, EngineDescriptor, InFlightState, Param, Pool, PoolStats, Queryable, QueryOptions, ResetMode, Result, RowMode, ServerInfo, TransactionOptions, TransactionState, TxStatus } from "./contracts/index.ts";
import { AbortError, BatchError, CommitOutcomeUnknownError, DriverError } from "./contracts/index.ts";
import type { ConnectionPool, SessionWaiter } from "./connection-pool.ts";
import type { Admission, Coordinator } from "./coordinator.ts";
import { closed, CONDITIONS, fail } from "./failures.ts";
import { NO_PARAMS, ServiceCall, sharedBackends, type Request, type Session } from "./session.ts";
import { unwatch, watch, type Abortable } from "./signals.ts";

const NONE: readonly Param[] = Object.freeze([]);
const nothing = (): void => {};
/** The signal of `transaction()` ended a wait of its own: the connection is discarded. */
const CUT: unique symbol = Symbol("cut");
const ARRAY: QueryOptions = Object.freeze({ rows: "array" });
/** How long `resolveOutcome` waits between lookups while the server still works on the transaction. */
const PENDING_DELAYS_MS = [50, 100, 200, 400, 800] as const;

/**
 * What the connection owes `transaction()` itself (BEGIN, COMMIT, ROLLBACK and the statements nobody
 * awaited), waited for as long as its signal allows (ADR 075). A signal that fires ends the wait at once;
 * behind one that has fired already there are `graceMs`, as for a cancel. Either way `cut` then gives the
 * connection up and the promise rejects with `CUT`. `answered` is called where an answer arrives, in the
 * same turn: an answer that is in stands.
 */
function owed<T>(signal: AbortSignal | undefined, graceMs: number, cut: () => void, start: (answered: () => void) => Promise<T>): Promise<T> {
  if (signal === undefined) return start(nothing);
  return new Promise<T>((resolve, reject) => {
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waiting: Abortable = {
      aborted: () => {
        if (over) return;
        answered();
        reject(CUT);
        cut();
      },
    };
    const answered = (): void => {
      over = true;
      clearTimeout(timer);
      unwatch(signal, waiting);
    };
    if (signal.aborted) timer = setTimeout(waiting.aborted, graceMs);
    else watch(signal, waiting);
    start(answered).then(
      (value) => {
        answered();
        resolve(value);
      },
      (error: unknown) => {
        answered();
        reject(error);
      },
    );
  });
}

/** What the driver saw of a transaction that it did not commit. */
type Seen = "rolled-back" | "unknown";

/** The fields of an end that the driver did not see: nothing to run again, and no claim of a rollback. */
const UNSEEN = { statementOutcome: "unknown", transactionState: "unknown", retry: "never" } as const;

/** What `transaction()` rejects with where its signal ended it before COMMIT was written. */
function aborted(cause: unknown, seen: Seen): DriverError {
  const error = fail("transaction-aborted", seen === "rolled-back" ? undefined : { ...UNSEEN, message: "aborted before COMMIT was sent; an answer was not seen, so what the transaction did is not known" });
  if (cause !== undefined && cause !== CUT) error.cause = cause;
  return error;
}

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
  /** `#`: a statement that waits still holds its values, and inspection must not reach them. */
  #params: readonly Param[];

  constructor(
    private readonly pool: DriverPool,
    readonly sql: string,
    params: readonly Param[],
    /** undefined once the caller is detached. */
    private resolve: Resolve | undefined,
  ) {
    this.#params = params;
  }

  takeParams(): readonly Param[] {
    const params = this.#params;
    this.#params = NO_PARAMS;
    return params;
  }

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
    if (this.session === null ? this.pool.connections.remove(this as SessionWaiter) : this.pool.coordinator.remove(this as Admission)) {
      return this.refused(fail("abort-while-queued"));
    }
    // Not queued means that a ping is on its way. The caller is told now; `granted` gives the session back.
    this.detach(fail("abort-while-queued"));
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

/** `run` and `batch` of a service pool: the path of `query`, with the call on the request. */
class ServiceQuery extends OptionedPoolQuery {
  constructor(
    pool: DriverPool,
    sql: string,
    params: readonly Param[],
    options: QueryOptions,
    resolve: Resolve,
    readonly call: ServiceCall,
  ) {
    super(pool, sql, params, options, resolve);
  }
}

/** A statement on a held session. */
class HeldQuery implements Request, Abortable {
  private detached = false;
  #params: readonly Param[];
  constructor(
    private readonly session: Session,
    readonly sql: string,
    params: readonly Param[],
    readonly mode: RowMode,
    readonly signal: AbortSignal | undefined,
    private readonly resolve: Resolve,
    private readonly reject: Reject,
  ) {
    this.#params = params;
  }
  takeParams(): readonly Param[] {
    const params = this.#params;
    this.#params = NO_PARAMS;
    return params;
  }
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

const ENDED: Record<string, string> = {
  "rolled-back": "the server ended the transaction: it was rolled back",
  committed: "the server ended the transaction: it is committed",
  "implicitly-committed": "the server ended the transaction by an implicit commit: the statements before this one are committed",
  unknown: "the server ended the transaction; whether it was committed or rolled back is not known",
};

/** The server's error, or one of the driver's own for a statement that succeeded, with what became of the transaction. */
function endedBy(engine: EngineDescriptor, sql: string, error: DriverError | undefined, said?: TransactionState): DriverError {
  const state: TransactionState = said ?? engine.transactionEnd?.(sql, error) ?? "unknown";
  const message = ENDED[state] as string;
  if (error === undefined) return new DriverError({ class: "internal", phase: "execute", statementOutcome: "applied", transactionState: state, retry: "never", redacted: false, message });
  const fields = { class: error.class, phase: error.phase, statementOutcome: error.statementOutcome, transactionState: state, retry: state === "rolled-back" ? error.retry : ("never" as const), redacted: error.redacted, vendor: error.vendor, condition: error.condition, message: `${error.message}; ${message}` };
  return error instanceof AbortError ? new AbortError(fields) : new DriverError(fields);
}

/** A statement of `transaction()`: its answer is where an end by the server is seen (ADR 067). */
class TxQuery extends HeldQuery {
  constructor(
    session: Session,
    sql: string,
    params: readonly Param[],
    mode: RowMode,
    signal: AbortSignal | undefined,
    resolve: Resolve,
    reject: Reject,
    /** Once, when the session is done with it, also after the caller was detached. */
    private readonly answered: (error: unknown) => unknown,
  ) {
    super(session, sql, params, mode, signal, resolve, reject);
  }
  override done(result: Result): void {
    this.answered(undefined);
    super.done(result);
  }
  override fail(error: unknown): void {
    super.fail(this.answered(error));
  }
}

/**
 * The statements of one `transaction()`. Once the server's status says that the transaction is over, and
 * the driver did not end it, every later statement is refused and neither COMMIT nor ROLLBACK is sent.
 */
class TransactionRun implements Queryable {
  /** Set once: what `transaction()` rejects with. */
  ended: DriverError | undefined;
  /** Cleared when the driver ends it: a statement asked for later is refused. */
  open = true;
  /** Where statements go one at a time: settles when the last statement asked for is answered. */
  last: Promise<void> | undefined;
  /** The session's count of replaced transactions when this one began. */
  private began: number | undefined;
  /** BEGIN is answered: only from here on does the server's status speak of this transaction. */
  started = false;
  /** Statements handed to the session that it is not done with, also those whose caller was detached. */
  private owing = 0;
  /** A statement was given up without its answer: what it did is not known. */
  private lostOne = false;

  constructor(
    private readonly engine: EngineDescriptor,
    private readonly session: Session,
    private readonly released: () => boolean,
    /** The signal of `transaction()`: once it has fired, no further statement is sent. */
    private readonly signal: AbortSignal | undefined,
  ) {}

  /** BEGIN is answered. */
  begun(): void {
    this.began = this.session.restarts;
    this.started = true;
  }

  /** Every statement sent has its answer. */
  get allAnswered(): boolean {
    return this.owing === 0 && !this.lostOne;
  }

  /** The server's status says that the transaction is over, or its tracker that this is another one. */
  get over(): boolean {
    return this.session.txStatus === "idle" || this.session.restarts !== this.began;
  }

  /** The server's own word for how it ended, where it has one for an end since BEGIN. */
  get endedAs(): TransactionState | undefined {
    return this.session.restarts === this.began ? undefined : this.session.endedAs;
  }

  query(sql: string, params: readonly Param[] = NONE, options?: QueryOptions): Promise<Result> {
    if (!this.open || this.released()) return Promise.reject(fail("handle-released"));
    // Refused here and not in `send`: it takes no place in the order of statements.
    const refused = refusedOnHeld(this.engine, this.session, sql);
    if (refused !== undefined) return Promise.reject(refused);
    // An engine that pipelines, and not inside `transaction()`, gets one statement at a time (ADR 067).
    const { pipelining, pipeliningInTransaction } = this.session.capabilities;
    if (!pipelining || pipeliningInTransaction) return this.send(sql, params, options);
    let free!: () => void;
    const before = this.last;
    const mine = new Promise<void>((resolve) => (free = resolve));
    this.last = mine;
    if (before === undefined) return this.send(sql, params, options, free);
    return this.after(before, sql, params, options, free);
  }

  private async after(before: Promise<void>, sql: string, params: readonly Param[], options: QueryOptions | undefined, free: () => void): Promise<Result> {
    const signal = options?.signal;
    let stop: Abortable | undefined;
    if (signal !== undefined) {
      const aborted = new Promise<never>((_, reject) => {
        stop = { aborted: () => reject(fail("abort-before-send")) };
        if (signal.aborted) stop.aborted();
        else watch(signal, stop);
      });
      try {
        await Promise.race([before, aborted]);
      } catch (error) {
        // The statements behind still wait for the one in front of this one.
        void before.then(free);
        throw error;
      } finally {
        unwatch(signal, stop!);
      }
    } else await before;
    return this.send(sql, params, options, free);
  }

  private send(sql: string, params: readonly Param[], options: QueryOptions | undefined, free?: () => void): Promise<Result> {
    // The server's status, also where the reply that changed it was not one of these statements.
    if (this.ended === undefined && this.over) this.ended = endedBy(this.engine, "", undefined, this.endedAs);
    if (this.ended !== undefined) {
      free?.();
      return Promise.reject(fail("transaction-ended", { transactionState: this.ended.transactionState, message: this.ended.message }));
    }
    if (this.signal?.aborted === true) {
      free?.();
      return Promise.reject(fail("abort-before-send", { transactionState: "open" }));
    }
    this.owing++;
    return run(this.session, sql, params, options, (error) => {
      this.owing--;
      if (error instanceof DriverError && error.statementOutcome === "unknown") this.lostOne = true;
      free?.();
      if (this.ended !== undefined || !this.over) return error;
      const ended = (this.ended = endedBy(this.engine, sql, error as DriverError | undefined, this.endedAs));
      return error === undefined ? error : ended;
    });
  }
}

const STATE_OF: Record<TxStatus, TransactionState> = { idle: "none", "in-transaction": "open", failed: "failed-open", unknown: "unknown" };

/**
 * A held connection behind shared backends refuses what `pool.query` refuses: session state set there
 * would reach other clients (ADR 064 decision 6). Best effort, first words only.
 */
function refusedOnHeld(engine: EngineDescriptor, session: Session, sql: string): DriverError | undefined {
  if (!sharedBackends(session.serverInfo) || engine.refusedOnPooled?.(sql) === undefined) return undefined;
  return fail("session-state-refused", { transactionState: STATE_OF[session.txStatus] });
}

function run(session: Session, sql: string, params: readonly Param[] = NONE, options?: QueryOptions, answered?: (error: unknown) => unknown): Promise<Result> {
  const signal = options?.signal;
  if (signal?.aborted === true) {
    answered?.(undefined);
    return Promise.reject(fail("abort-before-send"));
  }
  const promise = new Promise<Result>(keep);
  const reject = rejectOf;
  try {
    const mode = options?.rows ?? "object";
    const q = answered === undefined ? new HeldQuery(session, sql, params, mode, signal, resolveOf, reject) : new TxQuery(session, sql, params, mode, signal, resolveOf, reject, answered);
    if (signal !== undefined) watch(signal, q);
    session.send(q);
  } catch (error) {
    // The next statement of a transaction must not wait for one that never left.
    answered?.(error);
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
    const refused = refusedOnHeld(this.pool.engine, this.session, sql);
    if (refused !== undefined) return Promise.reject(refused);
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
    const signal = options?.signal;
    // Asked again after every wait: a method, so that the compiler does not take the first answer for all.
    const fired = (): boolean => signal?.aborted === true;
    if (fired()) throw fail("abort-before-send");
    let token: CommitToken | undefined;
    const { begin, commit, rollback } = this.pool.transactions;
    const statements = new TransactionRun(this.pool.engine, this.session, () => this.released, signal);
    // The queryable handed out holds nothing else of the run.
    const tx: Queryable = { query: (sql, params, options) => statements.query(sql, params, options) };
    // An answer is still owed, so the connection goes nowhere but away. Where the release rode along with
    // COMMIT or ROLLBACK, this handle is released already and the release gives the slot back.
    const cut = (): void => {
      if (this.released) this.pool.connections.discard(this.session);
      else this.discard();
    };
    const wait = <V>(start: (answered: () => void) => Promise<V>): Promise<V> => owed(signal, this.pool.cancelTimeoutMs, cut, start);
    // The end of the transaction is the last thing this object writes (CX-03): a statement asked for
    // later is refused, and one asked for earlier is written earlier.
    const end = (sql: string): Promise<Result> =>
      wait((answered) => {
        const sent = run(this.session, sql, NONE, undefined, signal === undefined ? undefined : (error) => (answered(), error));
        if (release) this.release({ reset: "all" }, true);
        return sent;
      });
    const drain = async (): Promise<void> => {
      statements.open = false;
      const { last } = statements;
      if (last !== undefined) await wait(() => last);
    };
    // The end by the server that is known by now: a statement's answer, or the status, said so.
    const endSeen = (): DriverError | undefined =>
      statements.ended ?? (statements.started && !this.released && statements.over ? endedBy(this.pool.engine, "", undefined, statements.endedAs) : undefined);
    // A transaction that the server opened in place of this one is rolled back, never committed.
    const endReplacement = async (): Promise<void> => {
      const tx = this.session.txStatus;
      // `failed`: a statement written behind the end failed in the new transaction.
      if (!this.released && (tx === "in-transaction" || tx === "failed")) await end(rollback).catch(() => {});
    };
    // Ends a transaction that is not going to be committed. An end by the server comes first. `rolled-back`
    // is said only where every statement has its answer, none of them ended the transaction, and either
    // ROLLBACK is answered or the connection is given up (ADR 075).
    const abandon = async (): Promise<DriverError | Seen> => {
      const before = endSeen();
      if (before !== undefined) {
        await endReplacement();
        return before;
      }
      let rolledBack = false;
      // A failed rollback leaves the session unpooled.
      if (!this.released) await end(rollback).then(() => (rolledBack = true), () => {});
      // A statement written ahead of ROLLBACK may only now have said that it ended the transaction.
      if (statements.ended !== undefined) return statements.ended;
      return statements.allAnswered && (rolledBack || this.session.state !== "ready") ? "rolled-back" : "unknown";
    };
    let value: T;
    try {
      await wait(async () => {
        const begun = run(this.session, begin);
        // Behind BEGIN in the same flight: the id costs no round trip (ADR 049).
        const captured = probe === undefined ? undefined : run(this.session, probe.capture, NONE, ARRAY);
        captured?.catch(() => {});
        await begun;
        statements.begun();
        if (captured !== undefined) token = Object.freeze({ engine: this.pool.engine.id, id: String(((await captured).rows[0] as unknown[])[0]) });
      });
      // The signal fired between the answer to BEGIN and here: the callback does not run.
      if (fired()) throw CUT;
      value = await work(tx);
    } catch (error) {
      await drain().catch(() => {});
      const seen = await abandon();
      // What the server did to the transaction comes first: the caller's error alone would hide it.
      if (typeof seen !== "string") {
        if (error !== seen && error !== CUT) seen.cause = error;
        throw seen;
      }
      // Else the caller's error is the one to report.
      if (fired()) throw aborted(error, seen);
      throw error;
    }
    try {
      await drain();
    } catch {
      // The signal gave up a statement nobody awaited, and the connection with it.
      const seen = await abandon();
      throw typeof seen === "string" ? aborted(CUT, seen) : seen;
    }
    this.check();
    // No statement of the callback ended it and it is over: nothing can be committed.
    const over = endSeen();
    if (over !== undefined) {
      await endReplacement();
      throw over;
    }
    if (fired() || this.session.txStatus === "failed") {
      const seen = await abandon();
      if (typeof seen !== "string") throw seen;
      if (fired()) throw aborted(undefined, seen);
      const failed = { class: "internal", phase: "commit", redacted: false } as const;
      throw new DriverError(
        seen === "rolled-back"
          ? { ...failed, statementOutcome: "rejected-no-effects", transactionState: "rolled-back", retry: "caller-decides", message: "a statement failed inside the transaction; it was rolled back, not committed" }
          : { ...failed, ...UNSEEN, message: "a statement failed inside the transaction and COMMIT was not sent; what the transaction did is not known" },
      );
    }
    try {
      await end(commit);
    } catch (error) {
      // A statement written ahead of COMMIT said that it ended the transaction.
      if (statements.ended !== undefined) throw statements.ended;
      const unanswered = { ...CONDITIONS["commit-outcome-unknown"], redacted: false, condition: "commit-outcome-unknown" };
      // No server cancel: a COMMIT cut short is exactly what could not be told apart.
      if (error === CUT) throw new CommitOutcomeUnknownError({ ...unanswered, message: "the caller aborted while COMMIT was unanswered; the connection was discarded and the outcome is unknown" }, token);
      if (!lost(error)) {
        if (statements.allAnswered || !(error instanceof DriverError) || error.statementOutcome !== "not-sent") throw error;
        // COMMIT never left, on a connection that was lost with a statement unanswered.
        const gone = fail("dead-peer-in-flight", { phase: "commit" });
        gone.cause = error;
        throw gone;
      }
      throw new CommitOutcomeUnknownError({ ...unanswered, vendor: error.vendor }, token);
    }
    // Answered ahead of COMMIT: a statement nobody awaited that ended the transaction by itself.
    if (statements.ended !== undefined) throw statements.ended;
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
    }, true);
  }

  discard(): void {
    this.check();
    this.session.generation++;
    this.pool.connections.discard(this.session);
    this.pool.coordinator.release();
  }
}

export class DriverPool implements Pool {
  protected closing = false;
  readonly transactions: EngineDescriptor["transactions"];

  constructor(
    readonly engine: EngineDescriptor,
    readonly connections: ConnectionPool,
    readonly coordinator: Coordinator,
    readonly cancelTimeoutMs: number,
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
          if (admitted ? this.connections.remove(waiter) : this.coordinator.remove(waiter)) return waiter.refused(fail("abort-while-queued"));
          // Not queued: a ping is on its way. The caller is told now; `granted` gives the session back.
          reject(fail("abort-while-queued"));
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
    const signal = options?.signal;
    const handle = (await this.connect(signal === undefined ? undefined : { signal })) as Handle;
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

/** A pooled call has no connection the caller can name, so nothing may be left on one (ADR 071). */
const pooledStateRefused = (): DriverError =>
  fail("session-statement-on-pooled-query", { message: "a statement that changes connection state is refused on query, run and batch of the pool" });

export class DriverServicePool extends DriverPool implements ServicePool {
  declare readonly engine: ServiceEngine;

  override query(sql: string, params?: readonly Param[], options?: QueryOptions): Promise<Result> {
    if (this.engine.sessionState?.changedBy(sql) === true) return Promise.reject(pooledStateRefused());
    return super.query(sql, params, options);
  }

  run(sql: string, params: readonly Param[] = NONE, options: QueryOptions = {}): Promise<Effects> {
    if (this.engine.sessionState?.changedBy(sql) === true) return Promise.reject(pooledStateRefused());
    return this.call(new ServiceCall(), sql, params, options) as Promise<unknown> as Promise<Effects>;
  }

  batch(statements: readonly { readonly sql: string; readonly params?: readonly Param[] }[], options: QueryOptions = {}): Promise<readonly Effects[]> {
    const list = statements.map(({ sql, params = NONE }) => ({ sql, params: [...params] }));
    const refused = list.findIndex(({ sql }) => this.engine.sessionState?.changedBy(sql) === true);
    if (refused !== -1) return Promise.reject(new BatchError(pooledStateRefused(), refused));
    return this.call(new ServiceCall(list), "", NONE, options) as Promise<unknown> as Promise<readonly Effects[]>;
  }

  private call(call: ServiceCall, sql: string, params: readonly Param[], options: QueryOptions): Promise<Result> {
    const { signal } = options;
    if (this.closing) return Promise.reject(closed());
    if (signal?.aborted === true) return Promise.reject(fail("abort-before-send"));
    const promise = new Promise<Result>(keep);
    const reject = rejectOf;
    try {
      const q = new ServiceQuery(this, sql, params, options, resolveOf, call);
      if (signal !== undefined) watch(signal, q);
      this.coordinator.admit(q as Admission);
    } catch (error) {
      reject(error);
    }
    return promise;
  }
}
