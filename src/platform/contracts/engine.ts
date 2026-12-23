// What an engine gives the platform: its wire or embedded core and a descriptor.
import type { ByteAllocator, Bytes } from "./bytes.ts";
import type { CancelCapability, CapabilitySet, EndpointProfile, PoolerMode, ResetMode, TxStatus } from "./connection.ts";
import type { ErrorFields, Phase } from "./errors.ts";
import type { Endpoint, TransportFactory } from "./transport.ts";
import type { CodecRegistry, Param, Result, RowMode } from "./values.ts";

export interface Credentials {
  readonly user: string;
  readonly password?: string;
  readonly database?: string;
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

/** Sans-IO. Each encoder returns one buffer of exact size that the session writes as it is (rule 1). */
export interface WireCore {
  /** The first bytes of the login, or null where the server speaks first. */
  start(): Bytes | null;
  query(sql: string, params: readonly Param[], mode: RowMode): Bytes;
  /** A round trip with no statement. Answered through `result`. */
  ping(): Bytes;
  /** The commands of a release, in order, each answered once. `reset: "none"` only ends a transaction. */
  release(reset: ResetMode, rollback: boolean): readonly Bytes[];
  terminate(): Bytes;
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
  readonly credentials: Credentials;
  readonly openTransport: TransportFactory;
  readonly signal: AbortSignal;
}

export interface EngineDescriptor {
  /** A plain string: the platform does not know the engine names (ADR 044 decision 5). */
  readonly id: string;
  readonly contractVersion: string;
  /** Once per connection; the session freezes the result. */
  capabilities(facts: LoginFacts, endpoint: EndpointProfile): CapabilitySet;
  /** What the login says about a pooler. It can only restrict (ADR 051). */
  pooler(facts: LoginFacts): { readonly pooler: string; readonly mode: PoolerMode } | null;
  readonly transactions: { readonly begin: string; readonly commit: string; readonly rollback: string };
  /** Cold path: `raw` is what the core reported or threw. No server text in the message. */
  mapError(raw: unknown, context: { readonly phase: Phase; readonly tx: TxStatus }): ErrorFields;
}

export interface WireEngine extends EngineDescriptor {
  readonly class: "wire";
  newCore(sink: WireSink, bytes: ByteAllocator, credentials: Credentials): WireCore;
  /**
   * Absent where the engine has no server request. Resolves when the fence holds: no byte of this
   * request can reach a statement sent afterwards. Rejects when that is not known.
   */
  cancel?(request: CancelRequest): Promise<void>;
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
