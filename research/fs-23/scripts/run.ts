// Conformance for every target, then an independent read of what was committed (bun:sqlite on the file).
import { Database } from "bun:sqlite";
import { $ } from "bun";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "@tursodatabase/database";
import { httpCarrier } from "../src/engines/hrana-http.ts";
import { wsCarrier } from "../src/engines/hrana-ws.ts";
import { hranaCore } from "../src/engines/hrana.ts";
import { tursoCore } from "../src/engines/turso.ts";
import { conformance } from "../src/platform/conformance.ts";
import { startSqld, stopSqld, copyDb } from "./sqld.ts";

const root = new URL("..", import.meta.url).pathname;
const work = `${root}work`;
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const write = (name: string, value: unknown) => writeFileSync(`${root}results/${name}`, JSON.stringify(value, null, 1) + "\n");
const independent: Record<string, unknown> = {};

// What conformance must have left: t = 1,2 (the atomic batches), kept = 1.
function read(path: string) {
  const db = new Database(path);
  try {
    const column = (sql: string) => db.query(sql).values().map((r) => Number(r[0]));
    return { t: column("SELECT a FROM t ORDER BY a"), kept: column("SELECT a FROM kept ORDER BY a") };
  } finally {
    db.close();
  }
}

const sqld = await startSqld("fs23-run");
for (const [target, carrier] of [
  ["sqld-http", () => httpCarrier({ url: sqld.http })],
  ["sqld-ws", () => wsCarrier({ url: sqld.ws })],
] as const) {
  write(`conformance.${target}.json`, { target, runtime: `Bun ${Bun.version}; ${sqld.version}`, ...(await conformance(hranaCore(carrier()))) });
  independent[target] = read(await copyDb("fs23-run", `${work}/${target}`));
}
await stopSqld("fs23-run");

const file = `${work}/turso.db`;
const core = await tursoCore(() => connect(file) as any, { statementTimeout: false });
write("conformance.turso-local.json", { target: "turso-local", runtime: `Bun ${Bun.version}; @tursodatabase/database 0.8.4`, ...(await conformance(core)) });
independent["turso-local"] = read(file);

await $`bun build ${root}src/hosts/worker.ts --target=browser --format=esm --external cloudflare:workers --external node:buffer --outfile ${work}/worker.js`.quiet();
await $`node ${root}scripts/cloudflare.mjs`.cwd(root);
for (const [target, dir] of [["d1-binding", "d1"], ["durable-object", "do"]] as const) {
  const files = (readdirSync(`${work}/cf/${dir}`, { recursive: true }) as string[]).filter((f) => f.endsWith(".sqlite") && !f.includes("metadata"));
  independent[target] = files.map((f) => read(`${work}/cf/${dir}/${f}`))[0] ?? "no database file found";
}
write("independent-read.json", independent);
