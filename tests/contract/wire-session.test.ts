// What the wire session does with an answer nothing asked for. The session is real; the core and the
// transport are scripted, because no server can be told to send one on demand.
import { expect, test } from "bun:test";
import type { Transport, WireEngine, WireSink } from "../../src/platform/contracts/index.ts";
import { WireSession } from "../../src/platform/wire-session.ts";

test("connection.unasked-error-breaks: a server error with no command in flight breaks the session", async () => {
  let sink!: WireSink;
  let closed = false;
  const transport = { open: async () => {}, write: () => {}, close: () => void (closed = true) } as unknown as Transport;
  const engine = {
    newCore: (s: WireSink) => {
      sink = s;
      return { start: () => null };
    },
    pooler: () => null,
    capabilities: () => ({}),
    mapError: () => ({ class: "internal", phase: "execute", statementOutcome: "unknown", transactionState: "unknown", retry: "never", redacted: true, message: "server" }),
  } as unknown as WireEngine;
  const connecting = WireSession.connect({ engine, openTransport: () => transport, endpoint: { host: "", port: 0 }, credentials: { user: "", password: () => undefined }, profile: {}, connectTimeoutMs: 1000, cancelTimeoutMs: 1000, suspectAfterMs: false, maxMessageBytes: 1 << 26 });
  await Promise.resolve();
  sink.loggedIn({ version: "1", params: {} }, "idle");
  const session = await connecting;
  let broken = 0;
  session.onBroken = () => broken++;

  sink.failure({}, "idle", false);

  expect([session.state, broken, closed]).toEqual(["broken", 1, true]);
});
