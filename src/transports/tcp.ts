// Plain TCP on `node:net` with `onread`, one implementation for Node and Bun (ADR 050).
import net from "node:net";
import type { Bytes, Endpoint, Transport, TransportEvents } from "../platform/contracts/index.ts";

export interface TcpOptions {
  /** Keepalive is on; this is the idle delay (FS-22 proposes 60 seconds). */
  readonly keepAliveDelayMs?: number;
}

class TcpTransport implements Transport {
  /** `#`: the socket holds the read buffer and unsent bytes, so inspection must not reach it. */
  #socket: net.Socket | undefined;
  private over = false;

  constructor(private readonly keepAliveDelayMs: number) {}

  alloc(size: number): Bytes {
    return Buffer.allocUnsafe(size);
  }
  byteLength(text: string): number {
    return Buffer.byteLength(text);
  }

  open(endpoint: Endpoint, events: TransportEvents, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted || this.over) return reject(new Error("aborted"));
      const socket = net.connect({
        host: endpoint.host,
        port: endpoint.port,
        onread: {
          // One reused buffer: the bytes are valid only during the call.
          buffer: Buffer.alloc(64 * 1024),
          callback: (size: number, buffer: Uint8Array): boolean => {
            events.data(buffer as Buffer, 0, size);
            return true;
          },
        },
      });
      this.#socket = socket;
      let connected = false;
      let failure: unknown;
      const onAbort = (): void => {
        socket.destroy(new Error("aborted"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      // Attached before the connect completes and never removed: without it Node throws and Bun
      // reports a reset as a clean end (FS-22).
      socket.on("error", (e) => {
        failure = e;
      });
      socket.on("close", () => {
        signal.removeEventListener("abort", onAbort);
        if (!connected) return reject(failure ?? new Error("closed before connect"));
        if (!this.over) {
          this.over = true;
          events.end(failure);
        }
      });
      socket.once("connect", () => {
        connected = true;
        signal.removeEventListener("abort", onAbort);
        socket.setNoDelay(true);
        socket.setKeepAlive(true, this.keepAliveDelayMs);
        resolve();
      });
    });
  }

  write(chunk: Bytes): void {
    this.#socket?.write(chunk);
  }

  sending(): boolean {
    return (this.#socket?.writableLength ?? 0) > 0;
  }

  close(): void {
    this.over = true;
    // Bytes already written (a terminate message) leave before the socket goes.
    const socket = this.#socket;
    if (socket === undefined) return;
    if (socket.writableLength === 0) socket.destroy();
    else socket.end(() => socket.destroy());
  }
}

export function tcpTransport(options: TcpOptions = {}): () => Transport {
  const delay = options.keepAliveDelayMs ?? 60_000;
  return () => new TcpTransport(delay);
}
