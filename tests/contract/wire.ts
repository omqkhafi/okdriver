// Helpers for the tests against real servers. `faulty` is fault injection on the real transport: the next
// transport it opens writes late, or writes nothing.
import type { Bytes, Credentials, Endpoint, Transport, TransportFactory } from "../../src/platform/contracts/index.ts";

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
}

export function faulty(inner: TransportFactory): { next: Fault | undefined; open: TransportFactory; silence(): void } {
  const silenced: (() => void)[] = [];
  const self = {
    next: undefined as Fault | undefined,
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
      const write = transport.write.bind(transport);
      transport.write = (chunk: Bytes): void => {
        if (dead) return;
        if (fault?.delayMs !== undefined) setTimeout(write, fault.delayMs, chunk);
        else write(chunk);
      };
      return transport;
    },
  };
  return self;
}
