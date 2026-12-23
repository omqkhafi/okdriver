// The one place a pool is put together. Entry projects call it with their engine and transport
// (ADR 047). Nothing here runs per query.
import type { Credentials, EmbeddedEngine, Endpoint, Pool, PoolOptions, ServiceEngine, ServicePool, TransportFactory, WireEngine } from "./contracts/index.ts";
import { DriverPool, DriverServicePool } from "./client.ts";
import { ConnectionPool } from "./connection-pool.ts";
import { Coordinator } from "./coordinator.ts";
import { seal } from "./credentials.ts";
import { EmbeddedSession } from "./embedded-session.ts";
import { ServiceSession } from "./service-session.ts";
import type { Session } from "./session.ts";
import { WireSession } from "./wire-session.ts";

const DEFAULTS = { connect: 10_000, pingAfterIdle: 30_000, ping: 3_000, cancel: 10_000, queue: 30_000, suspectAfter: 30_000 } as const;

function assemble(engine: WireEngine | EmbeddedEngine, max: number, o: PoolOptions, create: () => Promise<Session>): Pool {
  const connections = new ConnectionPool({
    max,
    pingAfterIdleMs: engine.class === "wire" ? (o.pingAfterIdleMs ?? DEFAULTS.pingAfterIdle) : false,
    pingTimeoutMs: o.pingTimeoutMs ?? DEFAULTS.ping,
    create,
  });
  return new DriverPool(engine, connections, new Coordinator(max, o.queueTimeoutMs ?? DEFAULTS.queue));
}

export interface WirePoolConfig extends PoolOptions {
  readonly endpoint: Endpoint;
  readonly credentials: Credentials;
}

export function createWirePool(engine: WireEngine, openTransport: TransportFactory, config: WirePoolConfig): Pool {
  const credentials = seal(config.credentials);
  return assemble(engine, config.max ?? 10, config, () =>
    WireSession.connect({
      engine,
      openTransport,
      endpoint: config.endpoint,
      credentials,
      profile: config.endpointProfile ?? {},
      connectTimeoutMs: config.connectTimeoutMs ?? DEFAULTS.connect,
      cancelTimeoutMs: config.cancelTimeoutMs ?? DEFAULTS.cancel,
      suspectAfterMs: config.suspectAfterMs ?? DEFAULTS.suspectAfter,
    }),
  );
}

/** One handle by default: a second writer on one database file only waits for the first. */
export function createEmbeddedPool(engine: EmbeddedEngine, config: PoolOptions = {}): Pool {
  return assemble(engine, config.max ?? 1, config, () => EmbeddedSession.open(engine, config.endpointProfile));
}

export interface ServicePoolConfig extends PoolOptions {
  /** Where the service takes one. Sealed as a password is (ADR 068). */
  readonly token?: string | undefined;
}

export function createServicePool(engine: ServiceEngine, config: ServicePoolConfig = {}): ServicePool {
  const credentials = seal({ user: "", ...(config.token === undefined ? {} : { password: config.token }) });
  const max = config.max ?? 1;
  const connections = new ConnectionPool({
    max,
    pingAfterIdleMs: false,
    pingTimeoutMs: config.pingTimeoutMs ?? DEFAULTS.ping,
    create: () => ServiceSession.open(engine, credentials, config.connectTimeoutMs ?? DEFAULTS.connect, config.endpointProfile),
  });
  return new DriverServicePool(engine, connections, new Coordinator(max, config.queueTimeoutMs ?? DEFAULTS.queue));
}
