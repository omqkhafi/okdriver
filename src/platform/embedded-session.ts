// The same session surface over a library in this process. A core may answer at once or later; the
// queue runs in a loop, so a long line of synchronous statements does not recurse.
import {
  DriverError,
  type CancelOutcome,
  type CapabilitySet,
  type ConnectionState,
  type EmbeddedCore,
  type EmbeddedEngine,
  type EndpointProfile,
  type ResetMode,
  type Result,
  type ServerInfo,
  type TxStatus,
} from "./contracts/index.ts";
import { fail } from "./failures.ts";
import { NO_PARAMS, type Request, type Session } from "./session.ts";

/** A marker behind the statements already asked for; the library never sees it. */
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

export class EmbeddedSession implements Session {
  state: ConnectionState = "ready";
  generation = 0;
  idleSince = 0;
  onBroken: (() => void) | undefined;
  private readonly queue: Request[] = [];
  private current: Request | undefined;
  private draining = false;
  private closing = false;

  private constructor(
    private readonly engine: EmbeddedEngine,
    private readonly core: EmbeddedCore,
    readonly serverInfo: ServerInfo,
    readonly capabilities: CapabilitySet,
  ) {}

  static async open(engine: EmbeddedEngine, profile: EndpointProfile = {}): Promise<EmbeddedSession> {
    const core = engine.newCore();
    try {
      const facts = await core.open();
      const info = Object.freeze({ version: facts.version, pooler: null, poolerMode: "direct" as const });
      return new EmbeddedSession(engine, core, info, Object.freeze(engine.capabilities(facts, profile)));
    } catch (e) {
      throw e instanceof DriverError ? e : new DriverError(engine.mapError(e, { phase: "connect", tx: "idle" }));
    }
  }

  get txStatus(): TxStatus {
    return this.state === "ready" ? this.core.txStatus() : "unknown";
  }

  send(r: Request): void {
    if (this.state !== "ready") return queueMicrotask(() => r.fail(fail("dead-peer-waiter")));
    if (r.signal?.aborted === true) return queueMicrotask(() => r.fail(fail("abort-before-send")));
    this.queue.push(r);
    this.drain();
  }

  private drain(): void {
    if (this.draining) return;
    this.draining = true;
    while (this.current === undefined && this.queue.length > 0) {
      const r = (this.current = this.queue.shift() as Request);
      if (r instanceof Barrier) {
        this.current = undefined;
        r.done();
        continue;
      }
      let answer: Result | Promise<Result>;
      try {
        answer = this.core.execute(r.sql, r.takeParams(), r.mode);
      } catch (e) {
        this.failed(r, e);
        continue;
      }
      if (answer instanceof Promise) {
        answer.then(
          (result) => this.answered(r, result),
          (e: unknown) => {
            this.failed(r, e);
            this.drain();
          },
        );
      } else {
        this.current = undefined;
        r.done(answer);
      }
    }
    this.draining = false;
  }

  private answered(r: Request, result: Result): void {
    this.current = undefined;
    r.done(result);
    this.drain();
  }

  private failed(r: Request, e: unknown): void {
    this.current = undefined;
    r.fail(e instanceof DriverError ? e : new DriverError(this.engine.mapError(e, { phase: "execute", tx: this.txStatus })));
  }

  /** No server to ask: a queued statement is dropped, a running one only releases its caller. */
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
    if (this.current !== undefined || this.queue.length > 0) {
      // Behind everything already asked for.
      return this.ping(0, () => this.settle(reset, ending, done));
    }
    if (reset === "none" && this.core.txStatus() === "idle") return done(true);
    let answer: void | Promise<void>;
    try {
      answer = this.core.reset(reset);
    } catch {
      return done(false);
    }
    if (answer instanceof Promise) answer.then(() => done(true), () => done(false));
    else done(true);
  }

  /** A library in this process needs no ping: this only waits behind the queued statements. */
  ping(_timeoutMs: number, done: (alive: boolean) => void): void {
    if (this.state !== "ready") return done(false);
    this.send(new Barrier(done));
  }

  close(): void {
    if (this.closing) return;
    this.closing = true;
    this.state = "closed";
    for (const r of this.queue.splice(0)) r.fail(fail("dead-peer-waiter"));
    void this.core.close();
  }
}
