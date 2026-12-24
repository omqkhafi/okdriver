// Defects planted around the driver to show that the simulator's judge finds them. `src/` has no switch
// for any of them: each wraps the engine or the pool from outside, or replaces one method of the driver's
// own classes for the length of a run.
import { ConnectionPool } from "../../src/platform/connection-pool.ts";
import { Coordinator } from "../../src/platform/coordinator.ts";
import { CommitOutcomeUnknownError, DriverError, type Pool } from "../../src/platform/contracts/index.ts";
import type { Check, Plant } from "../../src/verify/sim/index.ts";

/** Replaces a method, private ones too, and returns what puts it back. */
function replace(prototype: object, name: string, make: (original: (...args: any[]) => any) => (this: any, ...args: any[]) => any): () => void {
  const target = prototype as Record<string, (...args: any[]) => any>;
  const original = target[name]!;
  target[name] = make(original);
  return () => {
    target[name] = original;
  };
}

export interface Planted {
  readonly name: string;
  readonly what: string;
  /** The checks that can report it. */
  readonly checks: readonly Check[];
  /** False: it is run with no fault in the network, so that only the order of events can show it. */
  readonly faults: boolean;
  readonly plant: Plant;
}

export const PLANTED: readonly Planted[] = [
  {
    name: "broken-handed-out",
    what: "a connection that broke while a caller held it goes back to the pool",
    checks: ["handed-out"],
    faults: true,
    plant: {
      install: () =>
        replace(ConnectionPool.prototype, "release", (release) => function (s) {
          if (s.state !== "broken" || this.closed) return release.call(this, s);
          const waiter = this.waiters.shift();
          if (waiter !== undefined) waiter.granted(s);
          else this.idle.push(s);
        }),
    },
  },
  {
    name: "waiter-dropped",
    what: "a waiter whose queue deadline passes leaves the queue and is never told",
    checks: ["settles"],
    faults: true,
    plant: {
      install: () =>
        replace(Coordinator.prototype, "expire", () => function () {
          this.timer = undefined;
          while (this.queue.length > 0) {
            const left = this.queueTimeoutMs - ((performance.now() | 0) - this.since[0]);
            if (left > 0) return this.arm(left);
            this.since.shift();
            this.queue.shift();
          }
        }),
    },
  },
  {
    name: "late-cancel",
    what: "the fence drops before the server has taken the cancel request, which then hits a later statement",
    checks: ["late-cancel"],
    faults: false,
    plant: {
      engine: (engine) => ({
        ...engine,
        cancel: (request) => {
          void engine.cancel!(request).catch(() => {});
          return Promise.resolve();
        },
      }),
    },
  },
  {
    name: "lost-commit-as-rollback",
    what: "a COMMIT whose answer is lost is reported as rolled back",
    checks: ["outcome"],
    faults: true,
    plant: {
      pool: (pool): Pool => ({
        query: pool.query.bind(pool),
        connect: pool.connect.bind(pool),
        stats: pool.stats.bind(pool),
        resolveOutcome: pool.resolveOutcome.bind(pool),
        close: pool.close.bind(pool),
        transaction: (work, options) =>
          pool.transaction(work, options).catch((error: unknown) => {
            if (!(error instanceof CommitOutcomeUnknownError)) throw error;
            throw new DriverError({ class: "connection", phase: "commit", statementOutcome: "rejected-no-effects", transactionState: "rolled-back", retry: "safe", redacted: false, message: "planted" });
          }),
      }),
    },
  },
  {
    // Shows only where the caller's signal fires before the answer the connection still owes arrives.
    name: "owed-answer-pooled",
    what: "a connection given up while it still owes an answer is pooled again, not discarded",
    checks: ["handed-out", "outcome", "status", "recovers", "unexplained", "own-result"],
    faults: false,
    plant: {
      install: () =>
        replace(ConnectionPool.prototype, "discard", (discard) => function (s) {
          if (this.closed || s.state !== "ready" || s.head === undefined || s.reusable?.(false) === false) return discard.call(this, s);
          this.release(s);
        }),
    },
  },
];
