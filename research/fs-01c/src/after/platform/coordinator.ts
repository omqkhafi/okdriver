import type { ExecutionCoordinator, Waiter } from "./contracts/index.ts";
import { cancelled, queueTimeout } from "./failures.ts";

/**
 * FIFO admission with a concurrency limit. No promise, no lease object. A listener is added to a signal
 * only when the caller gave one and the work has to queue.
 */
export class SimpleCoordinator implements ExecutionCoordinator {
  active = 0;
  private queue: Waiter<void>[] = [];
  private cleanups = new Map<Waiter<void>, () => void>();
  constructor(readonly limit: number) {}

  get queued(): number {
    return this.queue.length;
  }

  admit(w: Waiter<void>): void {
    if (this.active < this.limit && this.queue.length === 0) {
      this.active++;
      w.granted();
      return;
    }
    this.queue.push(w);
    const { signal, queueTimeoutMs } = w;
    if (signal === undefined && queueTimeoutMs === undefined) return;
    const leave = (e: unknown): void => {
      const i = this.queue.indexOf(w);
      if (i < 0) return;
      this.queue.splice(i, 1);
      this.forget(w);
      w.refused(e);
    };
    const onAbort = (): void => leave(cancelled("aborted while queued"));
    const timer = queueTimeoutMs === undefined ? undefined : setTimeout(() => leave(queueTimeout(queueTimeoutMs)), queueTimeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    this.cleanups.set(w, () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    });
  }

  private forget(w: Waiter<void>): void {
    if (this.cleanups.size === 0) return;
    this.cleanups.get(w)?.();
    this.cleanups.delete(w);
  }

  release(): void {
    this.active--;
    while (this.active < this.limit && this.queue.length > 0) {
      const w = this.queue.shift() as Waiter<void>;
      this.forget(w);
      if (w.signal?.aborted === true) {
        w.refused(cancelled("aborted while queued (raced with release)"));
        continue;
      }
      this.active++;
      w.granted();
    }
  }
}
