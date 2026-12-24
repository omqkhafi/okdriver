// What the runner asks of its host (src/verify/adapter.ts): a second client that is not the subject, a
// TCP relay that makes faults outside the driver, and the errors nothing handled.
import { connect, createServer, type Socket } from "node:net";
import type { Host, Monitor, Relay, Target } from "../src/verify/index.ts";

/** Bun's built-in client for the servers, and the runtime's own SQLite for a file. */
export async function builtInMonitor(target: Target): Promise<Monitor> {
  if (target.engine === "sqlite") {
    const bun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";
    // A name in a variable: neither runtime resolves the other's module.
    const module: string = bun ? "bun:sqlite" : "node:sqlite";
    const sqlite = await import(module);
    const db = bun ? new sqlite.Database(target.path!) : new sqlite.DatabaseSync(target.path!);
    return {
      client: module,
      run: async (sql) => (db.prepare(sql).all() as object[]).map((row) => Object.values(row)),
      close: () => db.close(),
    };
  }
  const client = new (globalThis as unknown as { Bun: typeof Bun }).Bun.SQL({ adapter: target.engine, hostname: target.host!, port: target.port!, username: target.user!, database: target.database!, max: 1 });
  return {
    client: "Bun.sql (built in)",
    run: async (sql) => [...((await client.unsafe(sql).values()) as unknown[][])],
    close: () => client.close({ timeout: 1 }),
  };
}

interface Link {
  readonly client: Socket;
  frozen: boolean;
  /** Set after the cut: nothing of the server's reaches the client. */
  mute: boolean;
  drop(): void;
}

export async function relay(target: Target): Promise<Relay> {
  const links = new Set<Link>();
  const unanswered: Socket[] = [];
  let silent = false;
  let budget: number | undefined;
  let cutText: string | undefined;

  const server = createServer((client) => {
    client.on("error", () => {});
    if (silent) return void unanswered.push(client);
    const upstream = connect(target.port!, target.host!);
    upstream.on("error", () => {});
    const link: Link = {
      client,
      frozen: false,
      mute: false,
      drop: () => {
        client.destroy();
        upstream.destroy();
      },
    };
    links.add(link);
    client.on("data", (chunk: Buffer) => {
      if (link.frozen) return;
      if (cutText !== undefined && chunk.toString("latin1").toLowerCase().includes(cutText)) {
        cutText = undefined;
        link.mute = true;
        upstream.write(chunk);
        client.destroy();
        // Long enough for the server to read what was sent before its peer goes.
        setTimeout(() => upstream.destroy(), 500);
        return;
      }
      upstream.write(chunk);
    });
    upstream.on("data", (chunk: Buffer) => {
      if (link.frozen || link.mute) return;
      if (budget !== undefined && (budget -= chunk.length) <= 0) {
        link.mute = true;
        client.end(chunk.subarray(0, chunk.length + budget));
        budget = undefined;
        upstream.destroy();
        return;
      }
      client.write(chunk);
    });
    client.on("close", () => {
      links.delete(link);
      if (!link.mute) upstream.destroy();
    });
    upstream.on("close", () => {
      if (!link.mute && !link.frozen) client.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    target: { ...target, host: "127.0.0.1", port },
    freeze: () => {
      for (const link of links) link.frozen = true;
    },
    silent: () => void (silent = true),
    cutAfter: (bytes) => void (budget = bytes),
    cutAtClientText: (text) => void (cutText = text.toLowerCase()),
    close: () => {
      for (const link of links) link.drop();
      for (const socket of unanswered) socket.destroy();
      server.close();
    },
  };
}

export function createHost(monitor: (target: Target) => Promise<Monitor> = builtInMonitor): Host {
  const loose: unknown[] = [];
  process.on("uncaughtException", (error) => void loose.push(error));
  process.on("unhandledRejection", (error) => void loose.push(error));
  const bun = (globalThis as { Bun?: { version: string } }).Bun;
  return {
    runtime: bun === undefined ? `node ${process.versions.node}` : `bun ${bun.version}`,
    monitor,
    relay,
    unhandled: () => loose.splice(0),
  };
}
