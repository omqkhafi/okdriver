// The wire branch of FS-01's entry/compose.ts, copied; the embedded and service branches are left out
// because this study measures PostgreSQL only. Construction code: none of it runs per query.
import {
  Client,
  connectWithRetry,
  SimpleCoordinator,
  SimplePool,
  WireSession,
  type EngineDescriptor,
  type Endpoint,
  type SessionSource,
  type WireCore,
} from "../platform/index.ts";
import { TcpTransport } from "../transports/index.ts";

export interface EnginePackage {
  readonly class: "wire";
  readonly descriptor: EngineDescriptor;
  newCore(): WireCore;
}
export interface Target {
  readonly endpoint: Endpoint;
  readonly user: string;
  readonly database: string;
}
export interface OpenOptions {
  readonly limit: number;
  readonly poolMax?: number;
}
export interface Opened {
  readonly client: Client;
  close(): Promise<void>;
}

const never = new AbortController().signal;

export async function openClient(pkg: EnginePackage, target: Target, o: OpenOptions): Promise<Opened> {
  const coordinator = new SimpleCoordinator(o.limit);
  const pool = new SimplePool<WireSession>({
    max: o.poolMax ?? o.limit,
    create: () =>
      connectWithRetry(
        (sig) =>
          WireSession.connect(
            { descriptor: pkg.descriptor, core: pkg.newCore(), transport: new TcpTransport(), endpoint: target.endpoint, user: target.user, database: target.database },
            sig,
          ),
        10_000,
        never,
      ),
    destroy: (s) => s.close(),
  });
  const source: SessionSource = {
    async checkout(signal) {
      const pc = await pool.acquire(signal);
      return {
        session: pc.conn,
        release: () => (pc.conn.broken ? pc.destroy() : pc.release()),
        discard: () => pc.destroy(),
      };
    },
    close: () => pool.drain(Date.now() + 5000),
  };
  const client = new Client(pkg.descriptor, source, coordinator);
  return { client, close: () => client.close() };
}
