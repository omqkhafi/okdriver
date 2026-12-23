// The session surface over a service core (ADR 071). One statement at a time, in the order asked. What
// a service cannot be trusted with is refused here, before anything is sent: a parameter that is not a
// primitive, and an integer that a checked-number target would round.
import {
  BatchError,
  BatchFailure,
  codecErrorFields,
  DriverError,
  SERVICE_TRANSACTIONS,
  type CancelOutcome,
  type CapabilitySet,
  type CodecFailure,
  type ConnectionState,
  type Effects,
  type EndpointProfile,
  type Param,
  type ResetMode,
  type Result,
  type RowMode,
  type SealedCredentials,
  type ServerInfo,
  type ServiceCore,
  type ServiceEngine,
  type ServiceRows,
  type ServiceStatement,
  type ServiceTransaction,
  type TxStatus,
} from "./contracts/index.ts";
import { fail } from "./failures.ts";
import { NO_PARAMS, type Request, type Session } from "./session.ts";

const SAFE = Number.MAX_SAFE_INTEGER;
const unsafeInteger = (v: unknown): boolean => typeof v === "number" && Number.isInteger(v) && (v > SAFE || v < -SAFE);

function refuseParam(index: number, type: string, reason: string): never {
  throw { kind: "codec", direction: "encode", index, type, reason } satisfies CodecFailure;
}

/** A copy of the values as a core may take them, or a codec failure that never holds one. */
function checked(params: readonly Param[], int64: CapabilitySet["int64"]): readonly Param[] {
  if (params.length === 0) return NO_PARAMS;
  return params.map((p: unknown, i) => {
    if (p === null || typeof p === "string" || p instanceof Uint8Array) return p;
    if (typeof p === "boolean") return Number(p);
    if (typeof p === "number") {
      if (!Number.isFinite(p)) refuseParam(i + 1, "number", "a number that is not finite");
      if (int64 === "checked-number" && unsafeInteger(p)) refuseParam(i + 1, "number", "an integer beyond 2^53-1, which this target would round");
      return p;
    }
    if (typeof p === "bigint") {
      if (BigInt.asIntN(64, p) !== p) refuseParam(i + 1, "bigint", "an integer outside the 64-bit range");
      if (int64 !== "checked-number") return p;
      if (p > SAFE || p < -SAFE) refuseParam(i + 1, "bigint", "an integer beyond 2^53-1, which this target would round");
      return Number(p);
    }
    return refuseParam(i + 1, typeof p, "a parameter must be a primitive, bytes or null");
  });
}

function shape(x: ServiceRows, mode: RowMode, int64: CapabilitySet["int64"]): Result {
  const { fields } = x;
  const cell = (value: unknown, column: number): unknown => {
    if (int64 === "checked-number" && unsafeInteger(value)) {
      throw { kind: "codec", direction: "decode", index: column, type: "INTEGER", reason: "an integer beyond 2^53-1, which this target rounds" } satisfies CodecFailure;
    }
    if (mode !== "raw" || value === null || typeof value === "string" || value instanceof Uint8Array) return value;
    return String(value);
  };
  const rows = x.rows.map((values) => (mode === "object" ? Object.fromEntries(values.map((v, i) => [fields[i]!.name, cell(v, i)])) : values.map(cell)));
  return { fields, rows, affectedRows: null };
}

/** A rounded rowid is not given: the statement is applied, and the id is only meaningful after an insert. */
function effects(e: Effects): Effects {
  return { affectedRows: e.affectedRows, lastInsertId: unsafeInteger(e.lastInsertId) ? null : e.lastInsertId };
}

/** A marker behind the statements already asked for. */
class Barrier implements Request {
  readonly sql = "";
  readonly mode = "array" as const;
  readonly signal = undefined;
  constructor(private readonly then: (ok: boolean) => void) {}
  done(): void {
    this.then(true);
  }
  fail(): void {
    this.then(false);
  }
  takeParams() {
    return NO_PARAMS;
  }
  detach(): void {}
}

export class ServiceSession implements Session {
  state: ConnectionState = "ready";
  generation = 0;
  idleSince = 0;
  onBroken: (() => void) | undefined;
  private readonly queue: Request[] = [];
  private current: Request | undefined;
  private tx: ServiceTransaction | undefined;
  /** Aborted by `close` only: a caller's abort detaches and leaves the request to the service. */
  private readonly closing = new AbortController();

  private constructor(
    private readonly engine: ServiceEngine,
    private readonly core: ServiceCore,
    readonly serverInfo: ServerInfo,
    readonly capabilities: CapabilitySet,
  ) {}

  static async open(engine: ServiceEngine, credentials: SealedCredentials, connectTimeoutMs: number, profile: EndpointProfile = {}): Promise<ServiceSession> {
    const core = engine.newCore(credentials);
    const deadline = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // A binding takes no signal, so the deadline also wins the race.
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          deadline.abort();
          reject(fail("connect-failed"));
        }, connectTimeoutMs);
      });
      const facts = await Promise.race([core.open(deadline.signal), late]);
      const info = Object.freeze({ version: facts.version, pooler: null, poolerMode: "direct" as const });
      return new ServiceSession(engine, core, info, Object.freeze(engine.capabilities(facts, profile)));
    } catch (e) {
      void core.close().catch(() => {});
      throw e instanceof DriverError ? e : new DriverError(engine.mapError(e, { phase: "connect", tx: "idle" }));
    } finally {
      clearTimeout(timer);
    }
  }

  get txStatus(): TxStatus {
    if (this.state !== "ready") return "unknown";
    return this.tx?.open === true ? "in-transaction" : "idle";
  }

  send(r: Request): void {
    if (this.state !== "ready") return queueMicrotask(() => r.fail(fail("dead-peer-waiter")));
    if (r.signal?.aborted === true) return queueMicrotask(() => r.fail(fail("abort-before-send")));
    this.queue.push(r);
    this.drain();
  }

  private drain(): void {
    while (this.current === undefined && this.queue.length > 0) {
      const r = (this.current = this.queue.shift() as Request);
      if (r instanceof Barrier) {
        this.current = undefined;
        r.done();
        continue;
      }
      void this.perform(r);
    }
  }

  private async perform(r: Request): Promise<void> {
    let result: Result | undefined;
    let error: unknown;
    try {
      result = await this.execute(r);
    } catch (e) {
      error = this.typed(e);
    }
    this.current = undefined;
    if (result === undefined) r.fail(error);
    else r.done(result);
    this.drain();
  }

  private typed(e: unknown): DriverError {
    if (e instanceof DriverError) return e;
    const context = { phase: "execute" as const, tx: this.txStatus };
    if (e instanceof BatchFailure) return new BatchError(this.engine.mapError(e.raw, context), e.index);
    if ((e as CodecFailure | undefined)?.kind === "codec") {
      return new DriverError(codecErrorFields(this.engine.id, e as CodecFailure, "execute", context.tx === "in-transaction" ? "open" : "none"));
    }
    return new DriverError(this.engine.mapError(e, context));
  }

  private statement(sql: string, params: readonly Param[]): ServiceStatement {
    if (this.engine.refusedStatement(sql)) throw fail("unsupported-capability");
    return { sql, params: checked(params, this.capabilities.int64) };
  }

  private async execute(r: Request): Promise<Result> {
    const { signal } = this.closing;
    const { int64 } = this.capabilities;
    const { sql, call } = r;
    if (sql === SERVICE_TRANSACTIONS.begin) {
      if (this.core.openTransaction === undefined) throw fail("unsupported-capability");
      this.tx = await this.core.openTransaction(signal);
      return { fields: [], rows: [], affectedRows: null };
    }
    if (sql === SERVICE_TRANSACTIONS.commit || sql === SERVICE_TRANSACTIONS.rollback) {
      const { tx } = this;
      if (tx?.open === true) await (sql === SERVICE_TRANSACTIONS.commit ? tx.commit(signal) : tx.rollback(signal));
      this.tx = undefined;
      return { fields: [], rows: [], affectedRows: null };
    }
    if (call !== undefined) {
      const batch = call.take();
      if (batch === undefined) return effects(await this.core.run(this.statement(sql, r.takeParams()), signal)) as unknown as Result;
      // Every statement is checked before the first one is sent.
      const statements = batch.map((s, i) => {
        try {
          return this.statement(s.sql, s.params);
        } catch (e) {
          throw new BatchError((this.typed(e)), i);
        }
      });
      return (await this.core.batch(statements, signal)).map(effects) as unknown as Result;
    }
    const statement = this.statement(sql, r.takeParams());
    // Never outside an ended transaction: the handle is finished, not turned into autocommit.
    if (this.tx !== undefined && !this.tx.open) throw fail("transaction-ended");
    return shape(await (this.tx ?? this.core).query(statement, signal), r.mode, int64);
  }

  /**
   * A queued statement is dropped. A running one only releases its caller, with outcome `unknown`: no
   * service confirms a cancel, and the session stays busy until the call is answered.
   */
  cancel(target?: Request): Promise<CancelOutcome> {
    const r = target ?? this.current ?? this.queue[0];
    if (r === undefined) return Promise.resolve("idle");
    const i = this.queue.indexOf(r);
    if (i >= 0) {
      this.queue.splice(i, 1);
      r.fail(fail("abort-before-send"));
      return Promise.resolve("not-sent");
    }
    if (r !== this.current) return Promise.resolve("idle");
    r.detach(fail("abort-after-send"));
    return Promise.resolve("detached");
  }

  settle(reset: ResetMode, ending: boolean, done: (reusable: boolean) => void): void {
    if (this.state !== "ready") return done(false);
    // Behind everything already asked for.
    if (this.current !== undefined || this.queue.length > 0) return this.ping(0, () => this.settle(reset, ending, done));
    const { tx } = this;
    this.tx = undefined;
    if (tx?.open !== true) return done(true);
    tx.rollback(this.closing.signal).then(
      () => done(true),
      () => done(false),
    );
  }

  /** A service call needs no ping: this only waits behind the queued statements. */
  ping(_timeoutMs: number, done: (alive: boolean) => void): void {
    if (this.state !== "ready") return done(false);
    this.send(new Barrier(done));
  }

  close(): void {
    if (this.state === "closed") return;
    this.state = "closed";
    for (const r of this.queue.splice(0)) r.fail(fail("dead-peer-waiter"));
    this.closing.abort();
    void this.core.close().catch(() => {});
  }
}
