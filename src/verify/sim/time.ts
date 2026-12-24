// Virtual time and the scheduler. One queue holds everything that can happen later: the driver's timers,
// the network's deliveries, the server's work and the caller's own actions. Among what is due at the same
// instant the seed picks which runs first. A lane keeps its own order: the bytes of one direction of one
// connection, and timers of one duration, as a runtime's timer lists do.
//
// A step is over when every promise callback has run. A macrotask of the runtime runs only after its
// microtask queue is empty, so the loop waits for one real macrotask between two steps. That holds only
// while nothing waits on the runtime itself (a socket, a file, crypto.subtle): the driver's core does
// none of that with the empty password it takes today. A call that did would be reported as a hang.
import type { Random } from "./plan.ts";

export interface Event {
  readonly at: number;
  readonly seq: number;
  readonly lane: string;
  readonly run: () => void;
  over: boolean;
}

export class Time {
  now = 0;
  private seq = 0;
  private events: Event[] = [];

  /** `delay` is in virtual milliseconds. */
  after(delay: number, lane: string, run: () => void): Event {
    const event: Event = { at: this.now + Math.max(0, Math.trunc(delay)), seq: this.seq++, lane, run, over: false };
    this.events.push(event);
    return event;
  }

  cancel(event: Event): void {
    event.over = true;
  }

  /** Runs one event. False when nothing is left to happen. */
  step(next: Random): boolean {
    this.events = this.events.filter((e) => !e.over);
    if (this.events.length === 0) return false;
    let due = Infinity;
    for (const e of this.events) if (e.at < due) due = e.at;
    const heads = new Map<string, Event>();
    for (const e of this.events) if (e.at === due && !heads.has(e.lane)) heads.set(e.lane, e);
    const eligible = [...heads.values()];
    const chosen = eligible[eligible.length === 1 ? 0 : next(eligible.length)]!;
    chosen.over = true;
    this.now = due;
    chosen.run();
    return true;
  }
}

type Macrotask = (run: () => void) => void;

/** A real macrotask of the runtime, taken before anything here is replaced. */
const macrotask: Macrotask = ((): Macrotask => {
  const g = globalThis as unknown as { setImmediate?: Macrotask; setTimeout(run: () => void, ms: number): unknown };
  const immediate = g.setImmediate;
  if (immediate !== undefined) return (run) => immediate(run);
  const timeout = g.setTimeout;
  return (run) => void timeout.call(globalThis, run, 0);
})();

export const settled = (): Promise<void> => new Promise((resolve) => macrotask(resolve));

/** The wall clock of a run starts here. Nothing the driver does may depend on the real one. */
const EPOCH = 1_700_000_000_000;

/** What a simulated timer returns: the driver calls `unref` on it where there is one. */
class Handle {
  event: Event | undefined;
  unref(): this {
    return this;
  }
  ref(): this {
    return this;
  }
}

type Timer = (handler: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => unknown;

let installed = false;

/**
 * Replaces the global timers and clocks with `time`, and returns what puts the real ones back. These are
 * every source of time the driver reads (tests/architecture/time-sources.test.ts). `queueMicrotask` stays
 * real: microtasks run in the order they were queued, on every runtime. `onTimer` sees each timer fire.
 */
export function installTime(time: Time, onTimer: (ms: number) => void): () => void {
  if (installed) throw new Error("one simulated run at a time in a process");
  installed = true;
  const g = globalThis as unknown as Record<"setTimeout" | "setInterval" | "clearTimeout" | "clearInterval", unknown>;
  const saved = { setTimeout: g.setTimeout, setInterval: g.setInterval, clearTimeout: g.clearTimeout, clearInterval: g.clearInterval };
  const clock = performance as unknown as { now(): number };
  const realNow = clock.now;
  const ownNow = Object.getOwnPropertyDescriptor(performance, "now");
  const dateNow = Date.now;

  const timer = (repeat: boolean): Timer => (handler, ms, ...args) => {
    const handle = new Handle();
    // As Node does: a delay below one millisecond is one.
    const every = Math.max(1, Math.trunc(ms ?? 0));
    const arm = (): void => {
      handle.event = time.after(every, `timer ${every}`, () => {
        if (repeat) arm();
        onTimer(every);
        handler(...args);
      });
    };
    arm();
    return handle;
  };
  const clear = (real: unknown) => (handle: unknown): void => {
    if (handle instanceof Handle) {
      if (handle.event !== undefined) time.cancel(handle.event);
    } else if (handle !== undefined) (real as (h: unknown) => void).call(globalThis, handle);
  };

  g.setTimeout = timer(false);
  g.setInterval = timer(true);
  g.clearTimeout = clear(saved.clearTimeout);
  g.clearInterval = clear(saved.clearInterval);
  clock.now = () => time.now;
  Date.now = () => EPOCH + time.now;

  return () => {
    Object.assign(g, saved);
    if (ownNow === undefined) delete (performance as unknown as { now?: unknown }).now;
    else clock.now = realNow;
    Date.now = dateNow;
    installed = false;
  };
}
