// Drives any WireCore over any Transport. Answers come in the order sent. The oldest command has its own
// field, so one statement at a time never touches an array (FS-01c rule 7).
import {
  DriverError,
  AbortError,
  type Bytes,
  type CancelOutcome,
  type CapabilitySet,
  type ConnectionState,
  type Credentials,
  type Endpoint,
  type EndpointProfile,
  type LoginFacts,
  type PoolerMode,
  type ResetMode,
  type Result,
  type ServerInfo,
  type Transport,
  type TransportEvents,
  type TransportFactory,
  type TxStatus,
  type WireCore,
  type WireEngine,
  type WireSink,
} from "./contracts/index.ts";
import { fail } from "./failures.ts";
import type { Request, Session } from "./session.ts";

export interface WireSessionInit {
  readonly engine: WireEngine;
  readonly openTransport: TransportFactory;
  readonly endpoint: Endpoint;
  readonly credentials: Credentials;
  readonly profile: EndpointProfile;
  readonly connectTimeoutMs: number;
  readonly cancelTimeoutMs: number;
}

const RANK: Record<PoolerMode, number> = { unknown: 0, direct: 1, session: 2, transaction: 3, statement: 4 };

/** The declaration and the login, the more restrictive of the two (ADR 051: evidence only restricts). */
export function serverInfoOf(facts: LoginFacts, declared: EndpointProfile, login: { pooler: string; mode: PoolerMode } | null): ServerInfo {
  const said = declared.mode ?? "unknown";
  const heard = login?.mode ?? "unknown";
  return Object.freeze({
    version: facts.version,
    pooler: login?.pooler ?? declared.pooler ?? null,
    poolerMode: RANK[heard] > RANK[said] ? heard : said,
  });
}

/** A command of the driver's own: a ping or one step of a release. */
class Command implements Request {
  readonly sql = "";
  readonly params = [] as const;
  readonly mode = "array" as const;
  readonly signal = undefined;
  constructor(
    readonly bytes: Bytes,
    private readonly then: (ok: boolean) => void,
  ) {}
  done(): void {
    this.then(true);
  }
  fail(): void {
    this.then(false);
  }
  detach(): void {}
}

interface Fence {
  readonly target: Request;
  answered: boolean;
  result: Result | undefined;
  error: DriverError | undefined;
  canceled: boolean;
  /** undefined while the cancel request is on its way. */
  held: boolean | undefined;
  readonly outcome: Promise<CancelOutcome>;
  readonly settle: (o: CancelOutcome) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly abort: AbortController;
}

/** Outside the class: a closure inside `send` would cost every statement its scope object. */
function later(r: Request, error: DriverError): void {
  queueMicrotask(() => r.fail(error));
}

export class WireSession implements Session, WireSink, TransportEvents {
  state: ConnectionState = "connecting";
  txStatus: TxStatus = "unknown";
  serverInfo!: ServerInfo;
  capabilities!: CapabilitySet;
  generation = 0;
  idleSince = 0;
  onBroken: (() => void) | undefined;

  private readonly core: WireCore;
  private readonly transport: Transport;
  private head: Request | undefined;
  private readonly behind: Request[] = [];
  /** Not yet written: a cancel fence is up. */
  private readonly held: Request[] = [];
  private fence: Fence | undefined;
  private login: { resolve(): void; reject(e: unknown): void } | undefined;
  private dead: DriverError | undefined;

  private constructor(private readonly i: WireSessionInit) {
    this.transport = i.openTransport();
    this.core = i.engine.newCore(this, this.transport, i.credentials);
  }

  static async connect(init: WireSessionInit): Promise<WireSession> {
    const s = new WireSession(init);
    const abort = new AbortController();
    const timer = setTimeout(() => {
      abort.abort();
      s.break_(fail("connect-failed", { message: `connect and login took longer than ${init.connectTimeoutMs} ms` }));
    }, init.connectTimeoutMs);
    const ready = new Promise<void>((resolve, reject) => {
      s.login = { resolve, reject };
    });
    ready.catch(() => {});
    try {
      await s.transport.open(init.endpoint, s, abort.signal);
      const first = s.core.start();
      if (first !== null) s.transport.write(first);
      await ready;
      return s;
    } catch (e) {
      s.break_(e instanceof DriverError ? e : fail("connect-failed"));
      throw s.dead;
    } finally {
      clearTimeout(timer);
    }
  }

  // Commands.

  send(r: Request): void {
    // A failure found here is reported in a later turn: failing inside `send` would let a queue of bad
    // statements recurse through release and grant.
    if (this.dead !== undefined) return later(r, fail("dead-peer-waiter"));
    if (r.signal?.aborted === true) return later(r, fail("abort-before-send"));
    if (this.fence !== undefined) {
      this.held.push(r);
      return;
    }
    this.write(r);
  }

  private write(r: Request): void {
    let bytes: Bytes;
    try {
      bytes = r.bytes ?? this.core.query(r.sql, r.params, r.mode);
    } catch (e) {
      const error = e instanceof DriverError ? e : new DriverError(this.i.engine.mapError(e, { phase: "bind", tx: this.txStatus }));
      return later(r, error);
    }
    if (this.head === undefined) this.head = r;
    else this.behind.push(r);
    this.transport.write(bytes);
  }

  cancel(target?: Request): Promise<CancelOutcome> {
    const r = target ?? this.fence?.target ?? this.head ?? this.held[0];
    if (r === undefined || r instanceof Command) return Promise.resolve("idle");
    if (this.fence !== undefined && this.fence.target === r) return this.fence.outcome;
    const waiting = this.held.indexOf(r);
    if (waiting >= 0) {
      this.held.splice(waiting, 1);
      r.fail(fail("abort-before-send"));
      return Promise.resolve("not-sent");
    }
    if (r !== this.head && !this.behind.includes(r)) return Promise.resolve("idle");
    const key = this.core.cancelKey();
    const sole = r === this.head && this.behind.length === 0 && this.fence === undefined;
    if (sole && key !== null && this.capabilities.cancel === "server-request" && this.i.engine.cancel !== undefined) return this.raise(r, key);
    r.detach(fail("abort-after-send"));
    return Promise.resolve("detached");
  }

  /** Sends the cancel request and holds every later command until both it and the target are answered. */
  private raise(target: Request, key: unknown): Promise<CancelOutcome> {
    let settle!: (o: CancelOutcome) => void;
    const outcome = new Promise<CancelOutcome>((resolve) => (settle = resolve));
    const abort = new AbortController();
    const timer = setTimeout(() => {
      abort.abort();
      // The request is unanswered past the bound: nothing later may be sent on this connection.
      this.break_(fail("dead-peer-in-flight", { message: "the cancel request was not answered in time; the connection was discarded" }));
    }, this.i.cancelTimeoutMs);
    const fence: Fence = { target, answered: false, result: undefined, error: undefined, canceled: false, held: undefined, outcome, settle, timer, abort };
    this.fence = fence;
    const done = (held: boolean): void => {
      fence.held = held;
      this.lower();
    };
    this.i.engine
      .cancel!({ key, endpoint: this.i.endpoint, credentials: this.i.credentials, openTransport: this.i.openTransport, signal: abort.signal })
      .then(() => done(true), () => done(false));
    return outcome;
  }

  private lower(): void {
    const f = this.fence;
    if (f === undefined || !f.answered || f.held === undefined) return;
    this.fence = undefined;
    clearTimeout(f.timer);
    // A request that failed may still reach the server later: nothing more is sent on this connection.
    if (!f.held) this.break_(fail("dead-peer-in-flight", { message: "the cancel request failed; the connection was discarded" }));
    this.deliver(f);
    for (const r of this.held.splice(0)) this.send(r);
  }

  private deliver(f: Fence): void {
    f.settle(f.canceled ? "canceled" : "completed");
    if (f.error !== undefined) f.target.fail(f.error);
    else f.target.done(f.result as Result);
  }

  // What the core reports.

  reply(bytes: Bytes): void {
    this.transport.write(bytes);
  }

  private take(): Request | undefined {
    const r = this.head;
    this.head = this.behind.length === 0 ? undefined : this.behind.shift();
    return r;
  }

  loggedIn(facts: LoginFacts, tx: TxStatus): void {
    this.serverInfo = serverInfoOf(facts, this.i.profile, this.i.engine.pooler(facts));
    this.capabilities = Object.freeze(this.i.engine.capabilities(facts, { ...this.i.profile, ...(this.serverInfo.pooler === null ? {} : { pooler: this.serverInfo.pooler }) }));
    this.txStatus = tx;
    this.state = "ready";
    this.login?.resolve();
    this.login = undefined;
  }

  result(result: Result, tx: TxStatus): void {
    this.txStatus = tx;
    const r = this.take();
    if (r === undefined) return this.break_(fail("protocol-violation"));
    const f = this.fence;
    if (f !== undefined && f.target === r) {
      f.answered = true;
      f.result = result;
      return this.lower();
    }
    r.done(result);
  }

  failure(raw: unknown, tx: TxStatus, fatal: boolean): void {
    this.txStatus = tx;
    const phase = this.state === "connecting" ? "auth" : "execute";
    const error = new DriverError(this.i.engine.mapError(raw, { phase, tx }));
    if (this.state === "connecting") return this.break_(error);
    const r = this.take();
    // An error that answers nothing we sent: no later reply can be matched to its statement.
    if (r === undefined) return this.break_(fail("protocol-violation"));
    const f = this.fence;
    if (f !== undefined && f.target === r) {
      f.answered = true;
      f.canceled = this.i.engine.isCancelError(raw);
      f.error = f.canceled ? new AbortError(error) : error;
      if (fatal) this.break_(error, fail("dead-peer-in-flight"));
      else this.lower();
      return;
    }
    r.fail(error);
    // What is behind the statement the server answered gets no answer of its own.
    if (fatal) this.break_(error, fail("dead-peer-in-flight"));
  }

  // What the transport reports.

  data(buf: Bytes, start: number, end: number): void {
    try {
      this.core.receive(buf, start, end);
    } catch {
      this.break_(fail("protocol-violation"));
    }
  }

  end(): void {
    this.break_(fail("dead-peer-in-flight"));
  }

  /** The one terminal step: every command and every held statement settles. */
  private break_(error: DriverError, rest: DriverError = error): void {
    if (this.dead !== undefined) return;
    this.dead = error;
    this.state = "broken";
    this.txStatus = "unknown";
    this.transport.close();
    this.login?.reject(error);
    this.login = undefined;
    const f = this.fence;
    this.fence = undefined;
    if (f !== undefined) {
      clearTimeout(f.timer);
      f.abort.abort();
    }
    // Written and unanswered: each may or may not have run.
    for (let r = this.take(); r !== undefined; r = this.take()) r.fail(rest);
    // An answer already in hand is the truth about that statement.
    if (f !== undefined && f.answered) this.deliver(f);
    else f?.settle("detached");
    for (const r of this.held.splice(0)) r.fail(fail("dead-peer-waiter"));
    this.onBroken?.();
  }

  // Release, ping, close.

  settle(reset: ResetMode, ending: boolean, done: (reusable: boolean) => void): void {
    if (this.dead !== undefined) return done(false);
    const pending = this.head !== undefined || this.held.length > 0;
    // Statements still unanswered may open a transaction: wait for them behind a ping.
    if (pending && !ending) return this.ping(this.i.connectTimeoutMs, (ok) => (ok ? this.settle(reset, false, done) : done(false)));
    // Backends shared between clients, or a pooler whose mode nobody stated: end the transaction only.
    const { poolerMode, pooler } = this.serverInfo;
    const shared = poolerMode === "transaction" || poolerMode === "statement" || (poolerMode === "unknown" && pooler !== null);
    const mode = shared ? "none" : reset;
    const steps = this.core.release(mode, !ending && this.txStatus !== "idle");
    if (steps.length === 0 && !pending) return done(this.txStatus === "idle");
    let left = steps.length;
    let ok = true;
    const step = (answered: boolean): void => {
      ok = ok && answered;
      if (--left === 0) done(ok && this.dead === undefined && this.txStatus === "idle");
    };
    if (left === 0) return this.ping(this.i.connectTimeoutMs, (alive) => done(alive && this.txStatus === "idle"));
    for (const bytes of steps) this.send(new Command(bytes, step));
  }

  ping(timeoutMs: number, done: (alive: boolean) => void): void {
    if (this.dead !== undefined) return done(false);
    const timer = setTimeout(() => this.break_(fail("dead-peer-in-flight", { message: `no answer to a ping in ${timeoutMs} ms` })), timeoutMs);
    this.send(
      new Command(this.core.ping(), (ok) => {
        clearTimeout(timer);
        done(ok);
      }),
    );
  }

  close(): void {
    if (this.dead === undefined) this.transport.write(this.core.terminate());
    this.onBroken = undefined;
    this.break_(fail("dead-peer-in-flight", { message: "the connection was closed" }));
    this.state = "closed";
  }
}
