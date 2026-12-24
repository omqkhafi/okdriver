// A pooler that cannot be used without a password login, which the driver does not have yet (ADR 073).
// It is listed as blocked with the server's answer, never as passed. If a login works, this fails.
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { connect } from "node:net";
import { failure } from "../contract/conformance.ts";
import { at, open } from "./pooled.ts";

/** The server's first answer to a startup message, read without the driver. */
function answer(): Promise<string> {
  return new Promise((done, lost) => {
    const body = Buffer.from(`user\0${at!.credentials.user}\0database\0${at!.credentials.database}\0\0`);
    const head = Buffer.alloc(8);
    head.writeInt32BE(body.length + 8, 0);
    head.writeInt32BE(196608, 4);
    const socket = connect(at!.endpoint.port, at!.endpoint.host, () => socket.write(Buffer.concat([head, body])));
    socket.setTimeout(10_000, () => socket.destroy(new Error("no answer")));
    socket.on("error", lost);
    socket.once("data", (b: Buffer) => {
      socket.destroy();
      if (b[0] !== 0x52) return done(`message '${String.fromCharCode(b[0]!)}'`);
      const code = b.readInt32BE(5);
      done(code === 10 ? `AuthenticationSASL: ${b.toString("latin1", 9, b.readInt32BE(1) + 1).split("\0").filter(Boolean).join(", ")}` : `authentication request ${code}`);
    });
  });
}

test.skipIf(at === null)("the login is refused for want of a password", async () => {
  // The port answers before the tenant is served.
  let server = "";
  for (let i = 0; i < 60 && !server.startsWith("Authentication"); i++) {
    server = await answer().catch(String);
    if (!server.startsWith("Authentication")) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  expect(server).toStartWith("AuthenticationSASL");
  const { pool } = open();
  const error = await failure(pool.query("select 1"));
  expect(error.class).toBe("auth");
  await pool.close();
  writeFileSync(process.env.OKDRIVER_POOL_ANSWER!, `server's answer to the login: ${server}; the driver: ${error.class}, "${error.message}"`);
}, 90_000);
