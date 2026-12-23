// FIFO admission with a concurrency limit, separate from the connection pool (ADR 032). Granted in the
// caller's own stack when a slot is free: no promise and no lease object (FS-01c rules 4 and 5).
import { fail } from "./failures.ts";

export interface Admission {
  granted(): void;
  refused(error: unknown): void;
}

export class Coordinator {
  private active = 0;
  private readonly queue: Admission[] = [];
  private readonly timers = new Map<Admission, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly limit: number,
    private readonly queueTimeoutMs: number | undefined,
  ) {}

  get queued(): number {
    return this.queue.length;
  }

  admit(w: Admission): void {
    if (this.active < this.limit && this.queue.length === 0) {
      this.active++;
      return w.granted();
    }
    this.queue.push(w);
    if (this.queueTimeoutMs !== undefined) this.arm(w, this.queueTimeoutMs);
  }

  // A method of its own: a closure inside `admit` would cost every admission its scope object.
  private arm(w: Admission, ms: number): void {
    this.timers.set(
      w,
      setTimeout(() => {
        if (this.remove(w)) w.refused(fail("admission-timeout"));
      }, ms),
    );
  }

  /** Takes a waiter out of the queue. False when it is not queued. */
  remove(w: Admission): boolean {
    const i = this.queue.indexOf(w);
    if (i < 0) return false;
    this.queue.splice(i, 1);
    this.forget(w);
    return true;
  }

  private forget(w: Admission): void {
    if (this.timers.size === 0) return;
    clearTimeout(this.timers.get(w));
    this.timers.delete(w);
  }

  release(): void {
    this.active--;
    while (this.active < this.limit && this.queue.length > 0) {
      const next = this.queue.shift() as Admission;
      this.forget(next);
      this.active++;
      next.granted();
    }
  }

  refuseAll(error: () => unknown): void {
    for (const w of this.queue.splice(0)) {
      this.forget(w);
      w.refused(error());
    }
  }
}
