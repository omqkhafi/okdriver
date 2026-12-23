import type {
  CapabilitySet,
  Endpoint,
  EngineDescriptor,
  ObservedTx,
  Param,
  QueryResult,
  ServerFacts,
  Transport,
  TransactionState,
  WireCore,
  WireSink,
} from "./contracts/index.ts";
import { DriverError } from "./contracts/index.ts";
import { connectionFailure } from "./failures.ts";

/** One statement on its way. The session calls exactly one of `done` and `fail`. */
export interface Request {
  readonly sql: string;
  readonly params: readonly Param[];
  done(result: QueryResult): void;
  fail(e: unknown): void;
}

export interface WireSessionInit {
  descriptor: EngineDescriptor;
  newCore(sink: WireSink): WireCore;
  transport: Transport;
  endpoint: Endpoint;
  user: string;
  database: string;
}

export function stateOf(o: ObservedTx): TransactionState {
  switch (o) {
    case "idle": return "none";
    case "in-tx": return "open";
    case "failed": return "failed-open";
    default: return "unknown";
  }
}

/**
 * Drives any WireCore over any Transport. Answers come in the order sent. The oldest request has its own
 * field, so one statement at a time never touches an array (a push into an emptied array allocates).
 */
export class WireSession implements WireSink {
  capabilities!: CapabilitySet;
  transactionState: TransactionState = "none";
  private readonly core: WireCore;
  private head: Request | undefined;
  private readonly behind: Request[] = [];
  private startup: { resolve(): void; reject(e: unknown): void } | undefined;
  private dead: DriverError | undefined;

  private constructor(private readonly i: WireSessionInit) {
    this.core = i.newCore(this);
  }

  static async connect(init: WireSessionInit, signal: AbortSignal): Promise<WireSession> {
    const s = new WireSession(init);
    const { transport } = init;
    transport.onData((buf) => s.core.receive(buf));
    transport.onClose((err) => s.onClose(err));
    try {
      await transport.open(init.endpoint, signal);
    } catch (e) {
      if (e instanceof DriverError) throw e;
      throw connectionFailure(e, "connect", false);
    }
    const ready = new Promise<void>((resolve, reject) => {
      s.startup = { resolve, reject };
    });
    transport.write(s.core.startup(init.user, init.database));
    await ready;
    return s;
  }

  get broken(): boolean {
    return this.dead !== undefined;
  }

  send(r: Request): void {
    // A failure found here is reported in a later turn: failing inside `send` would let a queue of bad
    // statements recurse through release and grant.
    const dead = this.dead;
    if (dead !== undefined) return queueMicrotask(() => r.fail(dead));
    let bytes: Buffer;
    try {
      bytes = this.core.query(r.sql, r.params);
    } catch (e) {
      return queueMicrotask(() => r.fail(e));
    }
    if (this.head === undefined) this.head = r;
    else this.behind.push(r);
    this.i.transport.write(bytes);
  }

  private take(): Request | undefined {
    const r = this.head;
    this.head = this.behind.length === 0 ? undefined : this.behind.shift();
    return r;
  }

  ready(facts: ServerFacts): void {
    this.capabilities = this.i.descriptor.capabilities(facts);
    this.transactionState = stateOf(facts.observedTx);
    this.startup?.resolve();
    this.startup = undefined;
  }

  result(columns: readonly string[], rows: unknown[][], affectedRows: number | null, tx: ObservedTx): void {
    const r = this.take();
    this.transactionState = stateOf(tx);
    r?.done({ columns, rows, affectedRows, statementOutcome: "applied", transactionState: this.transactionState });
  }

  failure(raw: unknown, tx: ObservedTx, startup: boolean): void {
    void this.mapFailure(raw, tx, startup);
  }

  /** Cold path. */
  private async mapFailure(raw: unknown, observedTx: ObservedTx, startup: boolean): Promise<void> {
    const r = startup ? undefined : this.take();
    this.transactionState = stateOf(observedTx);
    try {
      // A value this driver could not decode: the server has run the statement.
      if (raw instanceof Error) {
        r?.fail(new DriverError({ class: "internal", phase: "fetch", statementOutcome: "applied", transactionState: this.transactionState, retry: "never", redacted: false, message: raw.message }));
        return;
      }
      const e = new DriverError(
        await this.i.descriptor.errors.map(raw, {
          phase: startup ? "auth" : "execute",
          sql: r?.sql ?? "",
          params: r?.params ?? [],
          observedTx,
          txOpenBefore: observedTx === "in-tx" || observedTx === "failed",
          probe: (sql, params) => new Promise((resolve, reject) => this.send({ sql, params, done: (q) => resolve(q.rows), fail: reject })),
        }),
      );
      if (startup) {
        this.dead = e;
        this.startup?.reject(e);
        this.startup = undefined;
      } else r?.fail(e);
    } catch (e) {
      r?.fail(e);
    }
  }

  private onClose(err: Error | undefined): void {
    const e = this.dead ?? connectionFailure(err ?? new Error("connection closed"), "execute", this.head !== undefined);
    this.dead = e;
    this.startup?.reject(e);
    this.startup = undefined;
    for (let r = this.take(); r !== undefined; r = this.take()) r.fail(e);
  }

  close(): void {
    if (this.dead === undefined) this.i.transport.write(this.core.terminate());
    this.dead = connectionFailure(new Error("closed"), "close", false);
    this.i.transport.close();
  }
}
