// FIFO admission with a concurrency limit, separate from the connection pool (ADR 032). Granted in the
// caller's own stack when a slot is free: no promise and no lease object (FS-01c rules 4 and 5).
import { fail } from "./failures.ts";

export interface Admission {
  granted(): void;
  refused(error: unknown): void;
}

const clock = (): number => performance.now() | 0;

export class Coordinator {
  private active = 0;
  private readonly queue: Admission[] = [];
  /** When each waiter of `queue` was queued, in the same order. */
  private readonly since: number[] = [];
  /** One timer for the whole queue: the deadline is the same for all, so the oldest expires first. */
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly limit: number,
    private readonly queueTimeoutMs: number | false,
  ) {}

  get queued(): number {
    return this.queue.length;
  }

  // `admit` and `release` run on every query and are kept small: the queue's work is in methods of its own.
  admit(w: Admission): void {
    if (this.active < this.limit && this.queue.length === 0) {
      this.active++;
      return w.granted();
    }
    this.enqueue(w);
  }

  private enqueue(w: Admission): void {
    this.queue.push(w);
    if (this.queueTimeoutMs === false) return;
    this.since.push(clock());
    if (this.timer === undefined) this.arm(this.queueTimeoutMs);
  }

  // A method of its own: a closure inside `admit` would cost every admission its scope object.
  private arm(ms: number): void {
    this.timer = setTimeout(() => this.expire(), ms);
  }

  private expire(): void {
    this.timer = undefined;
    const limit = this.queueTimeoutMs as number;
    while (this.queue.length > 0) {
      const left = limit - ((clock() - (this.since[0] as number)) | 0);
      if (left > 0) return this.arm(left);
      this.since.shift();
      (this.queue.shift() as Admission).refused(fail("admission-timeout"));
    }
  }

  private disarm(): void {
    if (this.queue.length > 0 || this.timer === undefined) return;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Takes a waiter out of the queue. False when it is not queued. */
  remove(w: Admission): boolean {
    const i = this.queue.indexOf(w);
    if (i < 0) return false;
    this.queue.splice(i, 1);
    this.since.splice(i, 1);
    this.disarm();
    return true;
  }

  release(): void {
    this.active--;
    if (this.queue.length > 0) this.grant();
  }

  private grant(): void {
    while (this.active < this.limit && this.queue.length > 0) {
      const next = this.queue.shift() as Admission;
      this.since.shift();
      this.disarm();
      this.active++;
      next.granted();
    }
  }

  refuseAll(error: () => unknown): void {
    const all = this.queue.splice(0);
    this.since.length = 0;
    this.disarm();
    for (const w of all) w.refused(error());
  }
}
