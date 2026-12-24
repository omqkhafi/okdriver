// The deterministic simulator (ADR 077). One seed gives one run: the pool's settings, what the callers do,
// when the network delivers, refuses and breaks, how long the server takes and which of two things due at
// once happens first. The run is on virtual time, and its trace is the same text on every runtime.
//
//   const result = await runSeed({ engine: postgres, server: postgresServer }, 7);
//
// The engine comes as an argument: this project imports only the platform. A third server is one new file
// under servers/.
import type { Pool, TransportFactory, WireEngine } from "../../platform/contracts/index.ts";
import { createWirePool } from "../../platform/index.ts";
import { Network } from "./network.ts";
import { random, type Random } from "./plan.ts";
import { Store, type SimTarget } from "./server.ts";
import { installTime, settled, Time } from "./time.ts";
import { hashOf, Trace } from "./trace.ts";
import { configurationOf, Workload, type Configuration, type Violation } from "./workload.ts";

export * from "./plan.ts";
export type { Dialect, ServerDefinition, SimTarget, Statement } from "./server.ts";
export { familyServer, mariadbServer, mysqlServer } from "./servers/mysql.ts";
export { postgresServer } from "./servers/postgres.ts";
export { Network, type NetworkOptions } from "./network.ts";
export { Store } from "./server.ts";
export { installTime, Time } from "./time.ts";
export { hashOf, Trace } from "./trace.ts";
export type { Check, Configuration, Violation } from "./workload.ts";

/** A defect put around the driver from outside, to show that the judge can fail (tests/sim/plants.ts). */
export interface Plant {
  engine?(engine: WireEngine): WireEngine;
  transport?(inner: TransportFactory): TransportFactory;
  pool?(pool: Pool): Pool;
  /** Called before the run; returns what undoes it. */
  install?(): () => void;
}

export interface RunOptions {
  /** Default true. False: no fault in the network, whatever the seed would draw. */
  readonly faults?: boolean;
  readonly plant?: Plant;
  /** How many rejections nobody handled have been seen: only the host can count them. */
  readonly unhandled?: () => number;
}

export interface RunResult {
  readonly seed: number;
  readonly violations: readonly Violation[];
  readonly trace: string;
  /** SHA-256 of the trace. */
  readonly hash: string;
  readonly configuration: Configuration;
  readonly steps: number;
  /** Virtual milliseconds the run lasted. */
  readonly simulatedMs: number;
}

export interface Driven {
  /** `body` settled. */
  readonly over: boolean;
  /** What `body` threw. */
  readonly crashed: unknown;
  readonly steps: number;
  readonly runaway: boolean;
}

/**
 * Runs `body` on `time` until nothing is left to happen, one event a step, the seed's order among those
 * due at once. The caller has installed `time`.
 */
export async function drive(time: Time, next: Random, body: () => Promise<void>): Promise<Driven> {
  let over = false;
  let crashed: unknown;
  body().then(
    () => (over = true),
    (error: unknown) => {
      over = true;
      crashed = error;
    },
  );
  let steps = 0;
  let runaway = false;
  for (;;) {
    await settled();
    if (!time.step(next)) break;
    if (++steps > STEP_LIMIT || time.now > TIME_LIMIT_MS) {
      runaway = true;
      break;
    }
  }
  await settled();
  return { over, crashed, steps, runaway };
}

/** A run that goes past either has not settled. */
const STEP_LIMIT = 200_000;
const TIME_LIMIT_MS = 3_600_000;

export async function runSeed(target: SimTarget, seed: number, options: RunOptions = {}): Promise<RunResult> {
  // A stream of its own for each kind of choice, so that a change in one does not move the others.
  const stream = (salt: number) => random(Math.imul(seed ^ salt, 0x9e3779b1) ^ salt);
  const configuration = configurationOf(stream(1), options.faults !== false);
  const time = new Time();
  const trace = new Trace(() => time.now);
  const store = new Store();
  const server = target.server.create({ time, next: stream(2), trace, store });
  const network = new Network(time, stream(3), trace, server, { faults: configuration.faults, latency: configuration.latency }, (chunk) => target.server.terminate(chunk));
  const order = stream(4);
  const violations: Violation[] = [];
  let steps = 0;
  const loose = options.unhandled?.() ?? 0;

  const undo = options.plant?.install?.();
  const restore = installTime(time, (ms) => trace.add(undefined, "-", `timer ${ms}`));
  try {
    const engine = options.plant?.engine?.(target.engine) ?? target.engine;
    const transport = options.plant?.transport?.(network.transport) ?? network.transport;
    const { max, queueTimeoutMs, suspectAfterMs, pingAfterIdleMs, cancelTimeoutMs, connectTimeoutMs } = configuration;
    const real = createWirePool(engine, transport, {
      endpoint: { host: "sim", port: 1 },
      credentials: { user: "okd", database: "okd" },
      max,
      queueTimeoutMs,
      suspectAfterMs,
      pingAfterIdleMs,
      cancelTimeoutMs,
      connectTimeoutMs,
    });
    const workload = new Workload({
      pool: options.plant?.pool?.(real) ?? real,
      next: stream(5),
      trace,
      dialect: target.server.dialect,
      store,
      configuration,
      verifiable: engine.commitProbe !== undefined,
      now: () => time.now,
      unfinished: () => server.unfinished().filter((id) => network.live(id)),
      calm: () => {
        network.options.faults = 0;
      },
    });
    const ran = await drive(time, order, () => workload.run());
    const { over, crashed } = ran;
    steps = ran.steps;
    if (ran.runaway) violations.push({ check: "settles", detail: `still running after ${steps} steps and ${time.now} ms` });
    if (crashed !== undefined) violations.push({ check: "typed", detail: `the run threw: ${(crashed as Error)?.message}` });
    if (!over && violations.length === 0) violations.push({ check: "settles", detail: `t=${time.now} a call was never answered: nothing is left to happen` });
    violations.push(...workload.violations);
    if (over) workload.judge();
    for (const v of workload.violations) if (!violations.includes(v)) violations.push(v);
    if (network.observed.late > 0) violations.push({ check: "not-reused", detail: `${network.observed.late} writes on a connection that had ended` });
  } finally {
    restore();
    undo?.();
  }
  const unhandled = (options.unhandled?.() ?? 0) - loose;
  if (unhandled > 0) violations.push({ check: "unhandled", detail: `${unhandled} rejections nobody handled` });
  const text = trace.text;
  return { seed, violations, trace: text, hash: await hashOf(text), configuration, steps, simulatedMs: time.now };
}
