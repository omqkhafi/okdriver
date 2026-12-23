import net from "node:net";
import type { Endpoint, Transport } from "../platform/contracts/index.ts";

/** Plain TCP. One chunk in, one write out: no array per write. */
export class TcpTransport implements Transport {
  private sock: net.Socket | undefined;
  private dataCb: ((buf: Buffer) => void) | undefined;
  private closeCb: ((err?: Error) => void) | undefined;
  private closedReported = false;

  open(target: Endpoint, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      const s = net.connect({ host: target.host, port: target.port });
      this.sock = s;
      s.setNoDelay(true);
      let connected = false;
      const onAbort = (): void => {
        s.destroy(Object.assign(new Error("aborted"), { name: "AbortError" }));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      s.once("connect", () => {
        connected = true;
        signal.removeEventListener("abort", onAbort);
        resolve();
      });
      s.on("data", this.dataCb as (b: Buffer) => void);
      s.on("error", (e) => {
        if (!connected) {
          signal.removeEventListener("abort", onAbort);
          reject(e);
        } else this.report(e);
      });
      s.on("close", () => this.report(undefined));
    });
  }
  private report(err: Error | undefined): void {
    if (this.closedReported) return;
    this.closedReported = true;
    this.closeCb?.(err);
  }
  write(chunk: Uint8Array): void {
    this.sock?.write(chunk);
  }
  /** Set before `open`. */
  onData(cb: (buf: Buffer) => void): void {
    this.dataCb = cb;
  }
  onClose(cb: (err?: Error) => void): void {
    this.closeCb = cb;
  }
  close(reason?: Error): void {
    this.closedReported = true;
    this.sock?.destroy(reason);
  }
}
