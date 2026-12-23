import type { ConnectionPool, Waiter } from "./contracts/index.ts";
import { cancelled } from "./failures.ts";

export interface SimplePoolOptions<C> {
  max: number;
  create(): Promise<C>;
  destroy(conn: C): void | Promise<void>;
}

/** Hands a connection to the waiter directly: no wrapper object and no promise per checkout. */
export class SimplePool<C> implements ConnectionPool<C> {
  private idle: C[] = [];
  private waiters: Waiter<C>[] = [];
  private listeners = new Map<Waiter<C>, () => void>();
  private size = 0;
  private creating = 0;
  private busy = 0;
  private closed = false;
  constructor(private readonly o: SimplePoolOptions<C>) {}

  acquire(w: Waiter<C>): void {
    if (this.waiters.length === 0 && this.idle.length > 0) {
      this.busy++;
      w.granted(this.idle.pop() as C);
      return;
    }
    this.waiters.push(w);
    const signal = w.signal;
    if (signal !== undefined) {
      const onAbort = (): void => {
        const i = this.waiters.indexOf(w);
        if (i < 0) return;
        this.waiters.splice(i, 1);
        this.listeners.delete(w);
        w.refused(cancelled("aborted while waiting for a connection"));
      };
      this.listeners.set(w, onAbort);
      signal.addEventListener("abort", onAbort, { once: true });
    }
    this.pump();
  }

  release(conn: C): void {
    this.busy--;
    if (this.closed) void this.o.destroy(conn);
    else if (this.waiters.length === 0) this.idle.push(conn);
    else {
      this.idle.push(conn);
      this.pump();
    }
  }

  discard(conn: C): void {
    this.busy--;
    this.size--;
    void this.o.destroy(conn);
    this.pump();
  }

  private next(): Waiter<C> {
    const w = this.waiters.shift() as Waiter<C>;
    if (w.signal !== undefined) {
      const onAbort = this.listeners.get(w);
      if (onAbort !== undefined) w.signal.removeEventListener("abort", onAbort);
      this.listeners.delete(w);
    }
    return w;
  }

  private pump(): void {
    while (this.waiters.length > 0 && this.idle.length > 0) {
      this.busy++;
      this.next().granted(this.idle.pop() as C);
    }
    while (!this.closed && this.waiters.length > this.creating && this.size < this.o.max) {
      this.size++;
      this.creating++;
      this.o.create().then(
        (conn) => {
          this.creating--;
          this.idle.push(conn);
          this.pump();
        },
        (err) => {
          this.creating--;
          this.size--;
          if (this.waiters.length > 0) this.next().refused(err);
          this.pump();
        },
      );
    }
  }

  async drain(deadline: number): Promise<void> {
    this.closed = true;
    while (this.waiters.length > 0) this.next().refused(cancelled("pool drained"));
    while ((this.busy > 0 || this.creating > 0) && Date.now() <= deadline) await new Promise((r) => setTimeout(r, 5));
    for (const c of this.idle.splice(0)) {
      this.size--;
      await this.o.destroy(c);
    }
  }
}

/** Retry `attempt` while it fails with a connection-class error, until `timeoutMs` has passed or `signal` aborts. */
export async function connectWithRetry<T>(
  attempt: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let delay = 20;
  for (;;) {
    if (signal.aborted) throw cancelled("aborted while connecting", "connect");
    try {
      return await attempt(signal);
    } catch (e) {
      const retryable = typeof e === "object" && e !== null && (e as { class?: string }).class === "connection";
      if (!retryable || Date.now() + delay > deadline) throw e;
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 250);
    }
  }
}
