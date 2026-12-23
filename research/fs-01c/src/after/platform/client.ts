import type {
  ConnectionPool,
  ExecutionCoordinator,
  Param,
  QueryResult,
  TransactionState,
  TransactionStatements,
  Waiter,
} from "./contracts/index.ts";
import { cancelled } from "./failures.ts";
import type { Request, WireSession } from "./wire-session.ts";

const NONE: readonly Param[] = Object.freeze([]);

/**
 * One object is the admission waiter, the pool waiter and the request in flight, and the caller's promise
 * is the only one. Order: admit, acquire, send; on the answer settle, release the connection, release the
 * slot (which may send the next statement in the same stack).
 */
class Query implements Waiter<void>, Waiter<WireSession>, Request {
  private session: WireSession | undefined;
  private admitted = false;
  constructor(
    private readonly client: Client,
    readonly sql: string,
    readonly params: readonly Param[],
    readonly signal: AbortSignal | undefined,
    private readonly resolve: (r: QueryResult) => void,
    private readonly reject: (e: unknown) => void,
  ) {}
  /** First with nothing (admitted), then with the connection. */
  granted(session: WireSession | void): void {
    if (session === undefined) {
      this.admitted = true;
      return this.client.pool.acquire(this);
    }
    this.session = session;
    if (this.signal?.aborted === true) return this.fail(cancelled("aborted at admission"));
    session.send(this);
  }
  /** Refused by the pool: the admission slot goes back. Refused by the coordinator: there is none. */
  refused(e: unknown): void {
    if (this.admitted) this.client.coordinator.release();
    this.reject(e);
  }
  done(result: QueryResult): void {
    this.resolve(result);
    this.finish();
  }
  fail(e: unknown): void {
    this.reject(e);
    this.finish();
  }
  private finish(): void {
    const s = this.session as WireSession;
    if (s.broken) this.client.pool.discard(s);
    else this.client.pool.release(s);
    this.client.coordinator.release();
  }
}

export interface Transaction {
  query(sql: string, params?: readonly Param[]): Promise<QueryResult>;
  commit(): Promise<TransactionState>;
  rollback(): Promise<TransactionState>;
}

export class Client {
  constructor(
    readonly transactions: TransactionStatements,
    readonly pool: ConnectionPool<WireSession>,
    readonly coordinator: ExecutionCoordinator,
  ) {}

  query(sql: string, params: readonly Param[] = NONE, signal?: AbortSignal): Promise<QueryResult> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted === true) return reject(cancelled("aborted before admission"));
      this.coordinator.admit(new Query(this, sql, params, signal, resolve, reject));
    });
  }

  /** Holds one admission and one connection until commit or rollback. Cold next to `query`. */
  async begin(signal?: AbortSignal): Promise<Transaction> {
    if (signal?.aborted === true) throw cancelled("aborted before admission");
    await new Promise<void>((granted, refused) => this.coordinator.admit({ signal, granted, refused }));
    let held: WireSession;
    const run = (sql: string, params: readonly Param[] = NONE): Promise<QueryResult> =>
      new Promise((done, fail) => held.send({ sql, params, done, fail }));
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      if (held !== undefined) {
        if (held.broken) this.pool.discard(held);
        else this.pool.release(held);
      }
      this.coordinator.release();
    };
    try {
      held = await new Promise<WireSession>((granted, refused) => this.pool.acquire({ signal, granted, refused }));
      await run(this.transactions.begin);
    } catch (e) {
      finish();
      throw e;
    }
    const end = async (sql: string, state: TransactionState): Promise<TransactionState> => {
      if (done) throw new Error("transaction already ended");
      try {
        await run(sql);
        return state;
      } finally {
        finish();
      }
    };
    return {
      query: (sql, params) => (done ? Promise.reject(new Error("transaction already ended")) : run(sql, params)),
      commit: () => end(this.transactions.commit, "committed"),
      rollback: () => end(this.transactions.rollback, "rolled-back"),
    };
  }

  close(): Promise<void> {
    return this.pool.drain(Date.now() + 5000);
  }
}
