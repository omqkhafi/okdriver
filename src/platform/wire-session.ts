// Drives any WireCore over any Transport. Answers come in the order sent. The oldest command has its own
// field, so one statement at a time never touches an array (FS-01c rule 7).
import {
  DriverError,
  AbortError,
  isServerText,
  type Bytes,
  type CancelOutcome,
  type CapabilitySet,
  type CodecFailure,
  type ConnectionState,
  type Endpoint,
  type EndpointProfile,
  type InFlightState,
  type LoginFacts,
  type OversizedMessage,
  type Param,
  type PoolerMode,
  type ResetMode,
  type Result,
  type SealedCredentials,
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
import { NO_PARAMS, sharedBackends, type Request, type Session } from "./session.ts";

export interface WireSessionInit {
  readonly engine: WireEngine;
  readonly openTransport: TransportFactory;
  readonly endpoint: Endpoint;
  readonly credentials: SealedCredentials;
  readonly profile: EndpointProfile;
  readonly connectTimeoutMs: number;
  readonly cancelTimeoutMs: number;
  /** `false`: no side-channel check (ADR 067). */
  readonly suspectAfterMs: number | false;
  /** The largest server message once logged in (ADR 068). */
  readonly maxMessageBytes: number;
}

/** The server announced a message over the limit. What was sent may have run; at login nothing was. */
function oversized({ size, limit }: OversizedMessage, connecting: boolean): DriverError {
  const which = connecting ? "that holds until login completes (option maxMessageBytes applies after it)" : "(option maxMessageBytes)";
  const message = `the server announced a message of ${size} bytes, over the ${limit} byte limit ${which}; the connection was discarded`;
  return fail("message-too-large", connecting ? { phase: "auth", statementOutcome: "not-sent", transactionState: "none", message } : { message });
}

const RANK: Record<PoolerMode, number> = { unknown: 0, direct: 1, session: 2, transaction: 3, statement: 4 };

/** The declaration and the login, the more restrictive of the two (ADR 051: evidence only restricts). */
export function serverInfoOf(facts: LoginFacts, declared: EndpointProfile, login: { pooler: string; mode: PoolerMode } | null): ServerInfo {
  const said = declared.mode ?? "unknown";
  const heard = login?.mode ?? "unknown";
  return Object.freeze({
    version: isServerText(facts.version) ? facts.version : "",
    pooler: login?.pooler ?? declared.pooler ?? null,
    poolerMode: RANK[heard] > RANK[said] ? heard : said,
  });
}

/** A command of the driver's own: a ping or one step of a release. */
class Command implements Request {
  readonly sql = "";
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
  takeParams(): readonly Param[] {
    return NO_PARAMS;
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

/** A statement on the side channel, which lives for this one question. */
class Ask implements Request {
  #params: readonly Param[];
  readonly mode = "array" as const;
  readonly signal = undefined;
  constructor(
    readonly sql: string,
    params: readonly Param[],
    readonly done: (result: Result) => void,
    readonly fail: (error: unknown) => void,
  ) {
    this.#params = params;
  }
  takeParams(): readonly Param[] {
    const params = this.#params;
    this.#params = NO_PARAMS;
    return params;
  }
  detach(): void {}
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
  /** `#`: it can hold an answer, so inspection must not reach it. */
  #fence: Fence | undefined;
  private login: { resolve(): void; reject(e: unknown): void } | undefined;
  private dead: DriverError | undefined;
  /** Counts what arrived, so that silence is seen without a timer per statement. */
  private received = 0;
  private watcher: ReturnType<typeof setInterval> | undefined;
  private seenHead: Request | undefined;
  private seenReceived = 0;
  private seenSending = false;
  private strikes = 0;
  private probing = false;

  get restarts(): number | undefined {
    return this.core.restarts;
  }

  get endedAs(): "committed" | "rolled-back" | undefined {
    return this.core.endedAs;
  }

  reusable(held: boolean): boolean {
    return this.core.reusable?.(held) !== false;
  }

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
      s.break_(e instanceof DriverError ? e : (s.unencodable(e) ?? fail("connect-failed")));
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
    if (this.#fence !== undefined) {
      this.held.push(r);
      return;
    }
    this.write(r);
  }

  private write(r: Request): void {
    let bytes: Bytes;
    try {
      bytes = r.bytes ?? this.core.query(r.sql, r.takeParams(), r.mode);
    } catch (e) {
      const error = e instanceof DriverError ? e : new DriverError(this.i.engine.mapError(e, { phase: "bind", tx: this.txStatus }));
      return later(r, error);
    }
    if (this.head === undefined) this.head = r;
    else this.behind.push(r);
    this.transport.write(bytes);
  }

  cancel(target?: Request): Promise<CancelOutcome> {
    const r = target ?? this.#fence?.target ?? this.head ?? this.held[0];
    if (r === undefined || r instanceof Command) return Promise.resolve("idle");
    if (this.#fence !== undefined && this.#fence.target === r) return this.#fence.outcome;
    const waiting = this.held.indexOf(r);
    if (waiting >= 0) {
      this.held.splice(waiting, 1);
      r.fail(fail("abort-before-send"));
      return Promise.resolve("not-sent");
    }
    if (r !== this.head && !this.behind.includes(r)) return Promise.resolve("idle");
    const key = this.core.cancelKey();
    const sole = r === this.head && this.behind.length === 0 && this.#fence === undefined;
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
    this.#fence = fence;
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
    const f = this.#fence;
    if (f === undefined || !f.answered || f.held === undefined) return;
    this.#fence = undefined;
    clearTimeout(f.timer);
    // A request that failed may still reach the server later: nothing more is sent on this connection.
    if (!f.held) this.break_(fail("dead-peer-in-flight", { message: "the cancel request failed; the connection was discarded" }));
    // What was held was asked before anything the target's answer can lead to (CX-03).
    for (const r of this.held.splice(0)) this.send(r);
    this.deliver(f);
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
    this.core.messageLimit = this.i.maxMessageBytes;
    this.state = "ready";
    this.login?.resolve();
    this.login = undefined;
    const every = this.i.suspectAfterMs;
    if (every !== false && this.i.engine.inFlight !== undefined) this.watch(every);
  }

  // The check of a silent statement (FS-22, ADR 067, ADR 075). Not a statement timeout: only the server's
  // own word that it runs nothing ends the connection, and it has to say so twice with nothing received
  // and nothing left to send. A server that is still reading a request says that it runs nothing.

  private watch(everyMs: number): void {
    this.watcher = setInterval(() => this.look(), everyMs);
    // The socket keeps the process alive, not this.
    (this.watcher as unknown as { unref?(): void }).unref?.();
  }

  private look(): void {
    const head = this.head;
    const received = this.received;
    const sending = this.transport.sending?.() === true;
    // Bytes still leaving, or that left since the last look, are progress.
    const leaving = sending || this.seenSending;
    this.seenSending = sending;
    if (head === undefined || this.#fence !== undefined || leaving || head !== this.seenHead || received !== this.seenReceived) {
      this.seenHead = head;
      this.seenReceived = received;
      this.strikes = 0;
      return;
    }
    if (this.probing) return;
    this.probing = true;
    void this.probe().then((state) => {
      this.probing = false;
      // Something arrived while the server was being asked: that answer is about the past.
      if (this.head !== head || this.received !== received) return;
      // As above: a request that began to leave during the question makes the answer about the past.
      if (state !== "gone" || this.transport.sending?.() === true) this.strikes = 0;
      else if (++this.strikes === 2) this.break_(fail("dead-peer-in-flight", { message: "the server no longer runs the statement and its answer did not arrive; the connection was discarded" }));
    });
  }

  /** Never rejects. Behind a pooler the ids of the login are not the server's, so nothing is asked. */
  async probe(): Promise<InFlightState> {
    const check = this.i.engine.inFlight;
    if (check === undefined || this.dead !== undefined || this.serverInfo.pooler !== null) return "unknown";
    const { poolerMode } = this.serverInfo;
    const key = this.core.cancelKey();
    if (key === null || (poolerMode !== "direct" && poolerMode !== "unknown")) return "unknown";
    let side: WireSession | undefined;
    try {
      side = await WireSession.connect({ ...this.i, suspectAfterMs: false });
      return check.verdict((await side.ask(check.lookup(key))).rows);
    } catch {
      return "unknown";
    } finally {
      side?.close();
    }
  }

  private ask(probe: { readonly sql: string; readonly params: readonly Param[] }): Promise<Result> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.break_(fail("dead-peer-in-flight")), this.i.connectTimeoutMs);
      this.send(
        new Ask(
          probe.sql,
          probe.params,
          (result) => (clearTimeout(timer), resolve(result)),
          (error) => (clearTimeout(timer), reject(error)),
        ),
      );
    });
  }

  result(result: Result, tx: TxStatus): void {
    this.txStatus = tx;
    const r = this.take();
    if (r === undefined) return this.break_(fail("protocol-violation"));
    const f = this.#fence;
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
    const f = this.#fence;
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
    this.received = (this.received + 1) | 0;
    try {
      this.core.receive(buf, start, end);
    } catch (e) {
      const large = (e as OversizedMessage | null)?.kind === "oversized-message";
      this.break_(large ? oversized(e as OversizedMessage, this.state === "connecting") : (this.unencodable(e) ?? fail("protocol-violation")));
    }
  }

  /** The core refused to write its part of the login (ADR 081): the caller's value, not the peer's bytes. */
  private unencodable(e: unknown): DriverError | undefined {
    const refused = this.state === "connecting" && (e as CodecFailure | null)?.kind === "codec" && (e as CodecFailure).direction === "encode";
    return refused ? new DriverError(this.i.engine.mapError(e, { phase: "bind", tx: "idle" })) : undefined;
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
    clearInterval(this.watcher);
    this.login?.reject(error);
    this.login = undefined;
    const f = this.#fence;
    this.#fence = undefined;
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

  settle(reset: ResetMode, ending: boolean, done: (reusable: boolean) => void, held = false): void {
    if (this.dead !== undefined) return done(false);
    // Held statements are encoded when the fence drops. A command encoded now would be read as the
    // answer to one of them, so the release waits for the fence too.
    if (this.#fence !== undefined) return void this.#fence.outcome.then(() => this.settle(reset, ending, done, held));
    const pending = this.head !== undefined;
    // Statements still unanswered may open a transaction: wait for them behind a ping. No deadline: a
    // long statement is not a dead peer, and `look` finds a dead one.
    if (pending && !ending) return this.behindAll((ok) => (ok ? this.settle(reset, false, done, held) : done(false)));
    // Backends shared between clients, or a pooler whose mode nobody stated: end the transaction only.
    // A session that goes no further is not reset: its transaction ends and it is closed.
    const mode = sharedBackends(this.serverInfo) || !this.reusable(held) ? "none" : reset;
    let steps: readonly Bytes[];
    try {
      steps = this.core.release(mode, !ending && this.txStatus !== "idle");
    } catch {
      return done(false);
    }
    if (steps.length === 0 && !pending) return done(this.txStatus === "idle" && this.reusable(held));
    let left = steps.length;
    let ok = true;
    const step = (answered: boolean): void => {
      ok = ok && answered;
      if (--left === 0) done(ok && this.dead === undefined && this.txStatus === "idle" && this.reusable(held));
    };
    if (left === 0) return this.behindAll((alive) => done(alive && this.txStatus === "idle" && this.reusable(held)));
    for (const bytes of steps) this.send(new Command(bytes, step));
  }

  private behindAll(done: (alive: boolean) => void): void {
    this.send(new Command(this.core.ping(), done));
  }

  ping(timeoutMs: number, done: (alive: boolean) => void): void {
    if (this.dead !== undefined) return done(false);
    const timer = setTimeout(() => this.break_(fail("dead-peer-in-flight", { message: `no answer to a ping in ${timeoutMs} ms` })), timeoutMs);
    this.behindAll((ok) => {
      clearTimeout(timer);
      done(ok);
    });
  }

  close(): void {
    if (this.dead === undefined) this.transport.write(this.core.terminate());
    this.onBroken = undefined;
    this.break_(fail("dead-peer-in-flight", { message: "the connection was closed" }));
    this.state = "closed";
  }
}
