// What an engine gives the platform: its wire or embedded core and a descriptor.
import type { ByteAllocator, Bytes } from "./bytes.ts";
import type { CancelCapability, CapabilitySet } from "./capabilities.ts";
import type { EndpointProfile, InFlightState, PoolerMode, ResetMode, TxStatus } from "./connection.ts";
import type { CommitOutcome, DriverError, ErrorFields, Phase, TransactionState } from "./errors.ts";
import type { Endpoint, TransportFactory } from "./transport.ts";
import type { CodecRegistry, Param, Result, RowMode } from "./values.ts";

export interface Credentials {
  readonly user: string;
  readonly password?: string;
  readonly database?: string;
}

/**
 * What an engine is given of them. The password is not a property: a method that only an
 * authentication step calls, so that no inspection, serializer or copy reads it (ADR 068).
 */
export interface SealedCredentials {
  readonly user: string;
  readonly database?: string;
  password(): string | undefined;
}

/** What the server stated during login. */
export interface LoginFacts {
  readonly version: string;
  /** Parameters the server announced, or what the greeting held. */
  readonly params: Readonly<Record<string, string>>;
}

/** What a wire core reports. One sink per connection, so the calls stay monomorphic (FS-01c rule 3). */
export interface WireSink {
  /** A reply the core owes the server during login or inside one command. */
  reply(bytes: Bytes): void;
  loggedIn(facts: LoginFacts, tx: TxStatus): void;
  /** The answer to the oldest unanswered command. */
  result(result: Result, tx: TxStatus): void;
  /** `fatal`: no later reply can be trusted; the connection is broken. */
  failure(raw: unknown, tx: TxStatus, fatal: boolean): void;
}

/** Thrown by a reader whose peer announced a message over `limit`, both counted with the header. */
export interface OversizedMessage {
  readonly kind: "oversized-message";
  readonly size: number;
  readonly limit: number;
}

/** Sans-IO. Each encoder returns one buffer of exact size that the session writes as it is (rule 1). */
export interface WireCore {
  /**
   * How often the server showed that a transaction ended or was replaced by another (ADR 067). Absent
   * where the protocol cannot show it.
   */
  readonly restarts?: number;
  /** What the server said of the latest of those ends. Absent where it does not say. */
  readonly endedAs?: "committed" | "rolled-back" | undefined;
  /**
   * False when the session may not serve another holder (ADR 064). `held`: a caller had the connection,
   * and could have run anything on it. Absent where every session may be reused.
   */
  reusable?(held: boolean): boolean;
  /** The first bytes of the login, or null where the server speaks first. */
  start(): Bytes | null;
  query(sql: string, params: readonly Param[], mode: RowMode): Bytes;
  /** A round trip with no statement. Answered through `result`. */
  ping(): Bytes;
  /** The commands of a release, in order, each answered once. `reset: "none"` only ends a transaction. */
  release(reset: ResetMode, rollback: boolean): readonly Bytes[];
  terminate(): Bytes;
  /**
   * The largest server message taken, header included. A core starts at the bound that holds before
   * login; the session raises it to the pool's `maxMessageBytes` when the login completes (ADR 068).
   */
  messageLimit: number;
  /** `buf[start, end)`, valid only during the call. */
  receive(buf: Bytes, start: number, end: number): void;
  /**
   * What a second connection needs to stop this one's statement: identity data from the login, never
   * from a query (FS-24). Null when the server gave none.
   */
  cancelKey(): unknown;
}

export interface CancelRequest {
  readonly key: unknown;
  readonly endpoint: Endpoint;
  readonly credentials: SealedCredentials;
  readonly openTransport: TransportFactory;
  readonly signal: AbortSignal;
}

/** A statement of the driver's own, with its parameters. Answered in the array row mode. */
export interface Probe {
  readonly sql: string;
  readonly params: readonly Param[];
}

/** The lookup of a lost COMMIT (ADR 049, ADR 067). */
export interface CommitProbe {
  /** Sent behind BEGIN, in the same flight. Its one cell is the id of the token. */
  readonly capture: string;
  lookup(id: string): Probe;
  /** `pending`: the server still works on it; ask again. */
  verdict(rows: readonly unknown[]): CommitOutcome | "pending";
}

/** The side-channel check of a silent statement (FS-22, ADR 067). */
export interface InFlightProbe {
  /** `key` is what `cancelKey` returned. */
  lookup(key: unknown): Probe;
  /** `gone`: the server says it runs nothing for that connection. */
  verdict(rows: readonly unknown[]): InFlightState;
}

export interface EngineDescriptor {
  /**
   * The condition that refuses this statement on `pool.query`, where no later statement is known to run
   * on the same connection (ADR 064). First words only: a best-effort guard.
   */
  refusedOnPooled?(sql: string): "session-statement-on-pooled-query" | "listen-on-pooled-statement" | undefined;
  /**
   * The server's status said that `sql` ended a transaction the driver did not end (ADR 067). This says
   * what became of it: `failure` is the statement's error, absent when it succeeded. Whether it ended is
   * never decided here. `unknown` where the engine cannot tell, and where this is absent.
   */
  transactionEnd?(sql: string, failure: DriverError | undefined): TransactionState;
  /** Absent where no lookup was shown to be correct. */
  readonly commitProbe?: CommitProbe;
  /** A plain string: the platform does not know the engine names (ADR 044 decision 5). */
  readonly id: string;
  readonly contractVersion: string;
  /** Once per connection. It narrows the entry's declared set and never widens it (ADR 066). */
  capabilities(facts: LoginFacts, endpoint: EndpointProfile): CapabilitySet;
  /** What the login says about a pooler. It can only restrict (ADR 051). */
  pooler(facts: LoginFacts): { readonly pooler: string; readonly mode: PoolerMode } | null;
  readonly transactions: { readonly begin: string; readonly commit: string; readonly rollback: string };
  /** Cold path: `raw` is what the core reported or threw. No server text in the message. */
  mapError(raw: unknown, context: { readonly phase: Phase; readonly tx: TxStatus }): ErrorFields;
}

export interface WireEngine extends EngineDescriptor {
  readonly class: "wire";
  newCore(sink: WireSink, bytes: ByteAllocator, credentials: SealedCredentials): WireCore;
  /**
   * Absent where the engine has no server request. Resolves when the fence holds: no byte of this
   * request can reach a statement sent afterwards. Rejects when that is not known.
   */
  cancel?(request: CancelRequest): Promise<void>;
  /** Absent where the server cannot be asked. */
  readonly inFlight?: InFlightProbe;
  /** True when the failure is the server's answer to a cancel request. */
  isCancelError(raw: unknown): boolean;
}

/** A library in this process. It may answer at once or return a promise. */
export interface EmbeddedCore {
  open(): LoginFacts | Promise<LoginFacts>;
  /** A columnar library turns its vectors into rows here; the platform never sees them. */
  execute(sql: string, params: readonly Param[], mode: RowMode): Result | Promise<Result>;
  txStatus(): TxStatus;
  /** Puts the handle back to its opened state. An open transaction is rolled back first. */
  reset(reset: ResetMode): void | Promise<void>;
  close(): void | Promise<void>;
}

export interface EmbeddedEngine extends EngineDescriptor {
  readonly class: "embedded";
  newCore(): EmbeddedCore;
}

export type { CancelCapability, CodecRegistry };
