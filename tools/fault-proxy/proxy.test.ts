// The proxy against a plain socket server and a plain socket client: what arrives, and how it ends.
import { describe, expect, test } from "bun:test";
import net from "node:net";
import { Framer } from "../../src/verify/recorder/framing.ts";
import { planFromSeed, type Fault, type Plan, type Position, type Shape } from "./plan.ts";
import { startProxy, type FaultProxy, type ProxyOptions } from "./proxy.ts";

/** A PostgreSQL reply of three messages: T of 7 bytes, D of 11, Z of 6. */
const REPLY = Buffer.from([0x54, 0, 0, 0, 6, 1, 2, 0x44, 0, 0, 0, 10, 1, 2, 3, 4, 5, 6, 0x5a, 0, 0, 0, 5, 0x49]);

interface Seen {
  readonly bytes: Buffer;
  readonly chunks: number;
  /** `end`: a clean close. A code such as `ECONNRESET`. `open`: still open after the wait. */
  readonly ended: string;
  readonly proxy: FaultProxy;
}

async function through(plan: Plan | undefined, options: Partial<ProxyOptions> = {}, reply = REPLY): Promise<Seen> {
  const server = net.createServer((s) => {
    s.on("error", () => {});
    // A startup message first, as `up` position 0 is one.
    s.once("data", () => s.write(reply));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const proxy = await startProxy({ target: { host: "127.0.0.1", port: (server.address() as net.AddressInfo).port }, ...(plan === undefined ? {} : { plan }), ...options });
  const chunks: Buffer[] = [];
  const client = net.connect(proxy.port, proxy.host);
  const ended = await new Promise<string>((resolve) => {
    const open = setTimeout(() => resolve("open"), 300);
    const over = (how: string): void => (clearTimeout(open), resolve(how));
    client.on("data", (c: Buffer) => chunks.push(c));
    client.on("end", () => over("end"));
    client.on("error", (e: NodeJS.ErrnoException) => over(e.code!));
    client.write(Buffer.from([0, 0, 0, 8, 0, 3, 0, 0]));
  });
  client.destroy();
  await proxy.close();
  server.close();
  return { bytes: Buffer.concat(chunks), chunks: chunks.length, ended, proxy };
}

const down = (at: Position, fault: Fault): Plan => ({ connection: 0, direction: "down", at, fault });

describe("fault proxy", () => {
  test("without a plan every byte passes and the messages are counted", async () => {
    const seen = await through(undefined, { protocol: "postgres" });
    expect(seen.bytes).toEqual(REPLY);
    expect(seen.proxy.connections[0]!.down.messages).toEqual([{ type: "T", length: 7 }, { type: "D", length: 11 }, { type: "Z", length: 6 }]);
    expect(seen.proxy.connections[0]!.up.messages).toEqual([{ type: "startup", length: 8 }]);
  });

  const cases: [string, Position, number][] = [
    ["a byte count", { bytes: 9 }, 9],
    ["before the first message", { message: 0, offset: 0 }, 0],
    ["a boundary", { message: 1, offset: 0 }, 7],
    ["inside a header", { message: 1, offset: 1 }, 8],
    ["the middle of a message", { message: 1, offset: "middle" }, 12],
    ["the middle of a message shorter than two headers", { message: 2, offset: "middle" }, 21],
    ["the last byte of a message", { message: 1, offset: "last" }, 17],
    ["after the last message", { message: 3, offset: 0 }, 24],
  ];
  for (const [what, at, bytes] of cases) {
    test(`reset at ${what}: the client gets ${bytes} bytes and a real RST`, async () => {
      const seen = await through(down(at, { kind: "reset" }), { protocol: "postgres" });
      expect([seen.bytes.length, seen.ended]).toEqual([bytes, "ECONNRESET"]);
      expect(seen.bytes).toEqual(REPLY.subarray(0, bytes));
      expect(seen.proxy.fired?.bytes).toBe(bytes);
    });

    test(`close at ${what}: the client gets ${bytes} bytes and a FIN`, async () => {
      const seen = await through(down(at, { kind: "close" }), { protocol: "postgres" });
      expect([seen.bytes.length, seen.ended]).toEqual([bytes, "end"]);
    });

    test(`silence at ${what}: the client gets ${bytes} bytes and the socket stays open`, async () => {
      const seen = await through(down(at, { kind: "silence" }), { protocol: "postgres" });
      expect([seen.bytes.length, seen.ended]).toEqual([bytes, "open"]);
    });
  }

  test("delay and fragment change nothing but time", async () => {
    const started = performance.now();
    const late = await through(down({ bytes: 3 }, { kind: "delay", ms: 40 }));
    expect(late.bytes).toEqual(REPLY);
    expect(performance.now() - started).toBeGreaterThan(35);
    const pieces = await through(down({ bytes: 0 }, { kind: "fragment", size: 1 }));
    expect(pieces.bytes).toEqual(REPLY);
    expect(pieces.chunks).toBeGreaterThan(1);
  });

  test("a fault toward the server: it gets the bytes before it, and the client a reset", async () => {
    const seen = await through({ connection: 0, direction: "up", at: { bytes: 5 }, fault: { kind: "reset" } });
    expect([seen.proxy.fired?.bytes, seen.ended]).toEqual([5, "ECONNRESET"]);
  });

  test("the MySQL framer names a type without reading a value", () => {
    const framer = new Framer("mysql", "down", { bare: false });
    const stream = [1, 0, 0, 0, 10, 2, 0, 0, 1, 0xfb, 0x41, 3, 0, 0, 1, 0xff, 1, 2];
    expect(stream.map((b) => framer.push(b)).filter((m) => m !== undefined)).toEqual([{ type: "greeting", length: 5 }, { type: "packet:1", length: 6 }, { type: "err", length: 7 }]);
  });

  test("a seed gives the same plan, and another seed another", () => {
    const shape: Shape = [{ up: 20, down: 60 }, { up: 2, down: 4 }];
    const plans = (from: number): string[] => Array.from({ length: 50 }, (_, i) => JSON.stringify(planFromSeed(from + i, shape)));
    expect(plans(1)).toEqual(plans(1));
    expect(new Set(plans(1)).size).toBeGreaterThan(45);
    for (const plan of plans(1).map((p) => JSON.parse(p) as Plan)) {
      const at = plan.at as { message: number };
      expect(at.message).toBeLessThanOrEqual(shape[plan.connection]![plan.direction]);
    }
  });
});
