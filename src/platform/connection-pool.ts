// Holds sessions and hands one to a waiter directly: no wrapper and no promise per checkout.
import { closed, fail } from "./failures.ts";
import { DriverError } from "./contracts/index.ts";
import type { Session } from "./session.ts";

/** Monotonic milliseconds as a small integer: `Date.now()` boxes a new number on every release. The
 * difference of two readings is taken with `| 0`, which stays right across the wrap. */
const clock = (): number => performance.now() | 0;

export interface SessionWaiter {
  granted(session: Session): void;
  refused(error: unknown): void;
}

export interface ConnectionPoolOptions {
  readonly max: number;
  readonly pingAfterIdleMs: number | false;
  readonly pingTimeoutMs: number;
  create(): Promise<Session>;
}

export class ConnectionPool {
  private readonly all = new Set<Session>();
  private readonly idle: Session[] = [];
  private readonly waiters: SessionWaiter[] = [];
  private connecting = 0;
  private closed = false;

  constructor(private readonly o: ConnectionPoolOptions) {}

  get counts(): { size: number; idle: number; busy: number; connecting: number; waiting: number } {
    return { size: this.all.size, idle: this.idle.length, busy: this.all.size - this.idle.length, connecting: this.connecting, waiting: this.waiters.length };
  }

  acquire(w: SessionWaiter): void {
    if (this.closed) return w.refused(closed());
    if (this.waiters.length === 0 && this.idle.length > 0) return this.hand(this.idle.pop() as Session, w);
    this.waiters.push(w);
    this.pump();
  }

  /** A session idle past the threshold is pinged before use (FS-22). */
  private hand(s: Session, w: SessionWaiter): void {
    const after = this.o.pingAfterIdleMs;
    if (after === false || ((clock() - s.idleSince) | 0) <= after) return w.granted(s);
    this.pingThenHand(s, w);
  }

  // Apart from `hand`, so that the usual path builds no scope for this closure.
  private pingThenHand(s: Session, w: SessionWaiter): void {
    s.ping(this.o.pingTimeoutMs, (alive) => {
      if (alive) return w.granted(s);
      this.discard(s);
      this.acquire(w);
    });
  }

  remove(w: SessionWaiter): boolean {
    const i = this.waiters.indexOf(w);
    if (i < 0) return false;
    this.waiters.splice(i, 1);
    return true;
  }

  release(s: Session): void {
    if (s.state !== "ready" || this.closed || s.reusable?.(false) === false) return this.discard(s);
    s.idleSince = clock();
    if (this.waiters.length > 0) (this.waiters.shift() as SessionWaiter).granted(s);
    else this.idle.push(s);
  }

  discard(s: Session): void {
    if (!this.all.delete(s)) return;
    s.close();
    this.pump();
  }

  private broken(s: Session): void {
    const i = this.idle.indexOf(s);
    // A busy session is discarded by its holder.
    if (i >= 0) {
      this.idle.splice(i, 1);
      this.discard(s);
    }
  }

  private pump(): void {
    while (!this.closed && this.connecting < this.waiters.length && this.all.size + this.connecting < this.o.max) {
      this.connecting++;
      this.o.create().then(
        (s) => {
          this.connecting--;
          this.all.add(s);
          s.onBroken = () => this.broken(s);
          // Dead before it was ever handed out counts as a failed connect: a server that kills every
          // new connection refuses waiters and does not keep them forever (CP-03).
          if (s.state !== "ready") {
            this.waiters.shift()?.refused(fail("connect-failed"));
            return this.discard(s);
          }
          this.release(s);
        },
        (error: unknown) => {
          this.connecting--;
          // One failed connect refuses one waiter: a kill storm cannot loop here (CP-03).
          this.waiters.shift()?.refused(error instanceof DriverError ? error : fail("connect-failed"));
          this.pump();
        },
      );
    }
  }

  async drain(timeoutMs: number): Promise<void> {
    this.closed = true;
    for (const w of this.waiters.splice(0)) w.refused(closed());
    const deadline = Date.now() + timeoutMs;
    while ((this.all.size > this.idle.length || this.connecting > 0) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    // Sessions still busy are closed too: their statements settle with a connection error.
    this.idle.length = 0;
    for (const s of this.all) this.discard(s);
  }
}
