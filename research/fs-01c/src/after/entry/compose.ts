// Construction code: none of it runs per query.
import { Client, connectWithRetry, SimpleCoordinator, SimplePool, WireSession, type EngineDescriptor, type Endpoint, type WireCore, type WireSink } from "../platform/index.ts";
import { TcpTransport } from "../transports/index.ts";

export interface EnginePackage {
  readonly class: "wire";
  readonly descriptor: EngineDescriptor;
  newCore(sink: WireSink): WireCore;
}
export interface Target {
  readonly endpoint: Endpoint;
  readonly user: string;
  readonly database: string;
}

const never = new AbortController().signal;

export function openClient(pkg: EnginePackage, target: Target, o: { limit: number; poolMax?: number }): { client: Client; close(): Promise<void> } {
  const pool = new SimplePool<WireSession>({
    max: o.poolMax ?? o.limit,
    create: () =>
      connectWithRetry(
        (sig) =>
          WireSession.connect(
            { descriptor: pkg.descriptor, newCore: pkg.newCore, transport: new TcpTransport(), endpoint: target.endpoint, user: target.user, database: target.database },
            sig,
          ),
        10_000,
        never,
      ),
    destroy: (s) => s.close(),
  });
  const client = new Client(pkg.descriptor.transactions, pool, new SimpleCoordinator(o.limit));
  return { client, close: () => client.close() };
}
