// PGlite behind its own socket server, on a free port. Prints the port and the version as one JSON line.
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { createServer } from "node:net";

const port = await new Promise((done) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => done(port));
  });
});
const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1" });
await server.start();
const version = (await db.query("show server_version")).rows[0].server_version;
const { version: packaged } = (await import("./node_modules/@electric-sql/pglite/package.json", { with: { type: "json" } })).default;
console.log(JSON.stringify({ port, version: `PGlite ${packaged} (PostgreSQL ${version})` }));
