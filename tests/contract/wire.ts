// Helpers for the tests against real servers. `faulty` is fault injection on the real transport: the next
// transport it opens writes late, writes nothing, or changes what it writes, so that a real server answers
// something else. It records every write and counts closes.
import type { Bytes, Credentials, Endpoint, Transport, TransportFactory } from "../../src/platform/contracts/index.ts";

/**
 * The variable that names a real server. Where it is not set the suite is skipped, except with
 * `OKDRIVER_REQUIRE_SERVERS=1`, which CI sets where servers run: a skip must not look like a pass.
 * A partial run (ADR 078) names in `OKDRIVER_NOT_PLANNED` the variables of the servers it did not
 * start, and only their suites may skip there.
 */
export function serverVariable(name: string, env: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
  const value = env[name];
  if (value !== undefined && value !== "") return value;
  if (env.OKDRIVER_REQUIRE_SERVERS === "1" && !(env.OKDRIVER_NOT_PLANNED ?? "").split(",").includes(name)) throw new Error(`${name} is not set and OKDRIVER_REQUIRE_SERVERS=1: the suites that need it may not be skipped`);
  return undefined;
}

export function server(spec: string | undefined): { endpoint: Endpoint; credentials: Credentials } | null {
  if (spec === undefined || spec === "") return null;
  const [address = "", user = "", database = ""] = spec.split("/");
  const [host = "127.0.0.1", port = "0"] = address.split(":");
  return { endpoint: { host, port: Number(port) }, credentials: { user, database } };
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export interface Fault {
  readonly delayMs?: number;
  readonly swallow?: boolean;
  /** Both of one length, so that the packet around them stays right. */
  readonly rewrite?: readonly [from: string, to: string];
}

export function faulty(inner: TransportFactory): { next: Fault | undefined; open: TransportFactory; silence(): void; sent: string[]; opened: number; closed: number } {
  const silenced: (() => void)[] = [];
  const self = {
    next: undefined as Fault | undefined,
    sent: [] as string[],
    opened: 0,
    closed: 0,
    /** Every transport open now stops writing: a peer that no longer answers. */
    silence(): void {
      for (const each of silenced.splice(0)) each();
    },
    open: (): Transport => {
      const fault = self.next;
      self.next = undefined;
      const transport = inner();
      let dead = fault?.swallow === true;
      silenced.push(() => (dead = true));
      self.opened++;
      const close = transport.close.bind(transport);
      let open = true;
      transport.close = (): void => {
        if (open) self.closed++;
        open = false;
        close();
      };
      const write = transport.write.bind(transport);
      transport.write = (chunk: Bytes): void => {
        if (dead) return;
        if (fault?.rewrite !== undefined) {
          const [from, to] = fault.rewrite;
          const i = chunk.toString("latin1", 0, chunk.length).indexOf(from);
          if (i >= 0) chunk.write(to, i, "latin1");
        }
        self.sent.push(chunk.toString("latin1", 0, chunk.length));
        if (fault?.delayMs !== undefined) setTimeout(write, fault.delayMs, chunk);
        else write(chunk);
      };
      return transport;
    },
  };
  return self;
}
