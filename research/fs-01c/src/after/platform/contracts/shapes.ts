// The redesigned hot-path shapes. Rules they follow: no ArrayBuffer per query, one pooled Buffer for the
// request, no intermediate object per parameter, value or message, callbacks on the sink instead of an
// array of event objects, and no promise between the caller's one promise and the socket.
import type { CapabilitySet } from "./capabilities.ts";
import type { ErrorMapper } from "./errors.ts";
import type { ObservedTx, Param, ServerFacts } from "./types.ts";

/** Reads one value in place: no slice of the receive buffer is made. */
export type Decoder = (buf: Buffer, start: number, end: number) => unknown;
export interface Column {
  readonly name: string;
  readonly type: number | string;
  readonly flags: number;
}
export interface CodecRegistry {
  decoder(column: Column): Decoder;
}

/** What a core reports. One sink per connection, so the calls stay monomorphic. */
export interface WireSink {
  ready(facts: ServerFacts): void;
  result(columns: readonly string[], rows: unknown[][], affectedRows: number | null, tx: ObservedTx): void;
  /** `startup`: the failure ended the login, no statement is involved. */
  failure(raw: unknown, tx: ObservedTx, startup: boolean): void;
}

/** Sans-IO. Each encoder returns one Buffer the caller writes as it is. */
export interface WireCore {
  startup(user: string, database: string): Buffer;
  query(sql: string, params: readonly Param[]): Buffer;
  terminate(): Buffer;
  receive(buf: Buffer): void;
}

export interface Transport {
  open(target: Endpoint, signal: AbortSignal): Promise<void>;
  write(chunk: Uint8Array): void;
  onData(cb: (buf: Buffer) => void): void;
  onClose(cb: (err?: Error) => void): void;
  close(reason?: Error): void;
}
export interface Endpoint {
  readonly host: string;
  readonly port: number;
}

/** Waits for admission or for a connection. Called in the caller's own stack when nothing is queued. */
export interface Waiter<T> {
  readonly signal: AbortSignal | undefined;
  /** Milliseconds in the admission queue. Absent means wait until aborted. */
  readonly queueTimeoutMs?: number | undefined;
  granted(value: T): void;
  refused(e: unknown): void;
}
export interface ExecutionCoordinator {
  admit(w: Waiter<void>): void;
  /** Once per grant. The client owns that rule; there is no lease object. */
  release(): void;
}
export interface ConnectionPool<C> {
  acquire(w: Waiter<C>): void;
  release(conn: C): void;
  discard(conn: C): void;
  drain(deadline: number): Promise<void>;
}

export interface TransactionStatements {
  readonly begin: string;
  readonly commit: string;
  readonly rollback: string;
}
export interface EngineDescriptor {
  readonly id: string;
  readonly class: "wire" | "embedded" | "service";
  readonly contractVersion: string;
  readonly transactions: TransactionStatements;
  capabilities(facts: ServerFacts): CapabilitySet;
  readonly errors: ErrorMapper;
  readonly codecs: CodecRegistry;
}
