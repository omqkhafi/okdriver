// D1 and Durable Objects SQLite on local workerd (miniflare): the shared suites run inside the worker,
// and `bun:sqlite` then reads the database files. Production Cloudflare is not run.
import { afterAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KEPT, KEPT_ROWS } from "./service.ts";
import type { Outcome } from "./workerd/bun-test.ts";

const dir = mkdtempSync(join(tmpdir(), "okdriver-workerd-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function suites(): Promise<Record<string, Outcome[]>> {
  const shim = join(import.meta.dir, "workerd/bun-test.ts");
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "workerd/worker.ts")],
    target: "browser",
    format: "esm",
    external: ["cloudflare:workers", "node:assert/strict"],
    plugins: [{ name: "bun-test", setup: (build) => void build.onResolve({ filter: /^bun:test$/ }, () => ({ path: shim })) }],
    outdir: dir,
  });
  if (!built.success) throw new AggregateError(built.logs, "the worker did not bundle");
  const node = Bun.spawn(["node", join(import.meta.dir, "workerd/run.mjs"), join(dir, "worker.js"), dir], { stdout: "inherit", stderr: "inherit" });
  if ((await node.exited) !== 0) throw new Error("miniflare failed");
  return JSON.parse(readFileSync(join(dir, "outcomes.json"), "utf8")) as Record<string, Outcome[]>;
}

/** The committed rows of each database file that has the table. */
function kept(): number[][] {
  const files = (readdirSync(join(dir, "state"), { recursive: true }) as string[]).filter((f) => f.endsWith(".sqlite"));
  return files.flatMap((file) => {
    const db = new Database(join(dir, "state", file));
    try {
      if (db.query("select 1 from sqlite_master where name = ?").get(KEPT) === null) return [];
      return [db.query(`select a from ${KEPT} order by a`).values().map((r) => Number(r[0]))];
    } finally {
      db.close();
    }
  });
}

describe("contract: D1 and Durable Objects on workerd", () => {
  test("real workerd: the shared and the service suites pass, and another reader sees the commits", async () => {
    const outcomes = await suites();
    expect(Object.keys(outcomes)).toEqual(["d1", "durable-objects"]);
    for (const [target, list] of Object.entries(outcomes)) {
      expect([target, list.filter((o) => o.verdict === "fail")]).toEqual([target, []]);
      expect(list.filter((o) => o.verdict === "pass").length).toBeGreaterThan(15);
      // Exactly what a target without interactive transactions cannot run.
      expect(list.filter((o) => o.verdict === "skip").length).toBe(6);
    }
    expect(kept()).toEqual([[...KEPT_ROWS], [...KEPT_ROWS]]);
  }, 60_000);
});
