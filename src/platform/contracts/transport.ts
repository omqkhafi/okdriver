import type { ByteAllocator, Bytes } from "./bytes.ts";

export interface Endpoint {
  readonly host: string;
  readonly port: number;
}

export interface TransportEvents {
  /** `buf[start, end)` is valid only during this call: what is kept is copied (ADR 050 decision 3). */
  data(buf: Bytes, start: number, end: number): void;
  /** The one terminal event of a transport, after `open` succeeded. `error` is absent for a clean close. */
  end(error: unknown): void;
}

export interface Transport extends ByteAllocator {
  /** The error listener is attached before the connect starts and is never removed (FS-22). */
  open(endpoint: Endpoint, events: TransportEvents, signal: AbortSignal): Promise<void>;
  write(chunk: Bytes): void;
  /**
   * True while bytes written are still in this process, waiting to be handed to the operating system.
   * What the kernel holds is not seen. A transport without it is read as sending nothing (ADR 075).
   */
  sending?(): boolean;
  /** Destroys the socket, a pending connect included. No `end` follows a local close. */
  close(): void;
}

/** One new, unopened transport per call: a connection owns it for its whole life. */
export type TransportFactory = () => Transport;
