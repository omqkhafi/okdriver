// PGlite through its own socket server with OKDriver's TCP transport: a smoke test only (ADR 073).
// The real transport is P6-T10.
import { describe, expect, test } from "bun:test";
import { createPool } from "../../src/entry/postgres/index.ts";
import { failure } from "../contract/conformance.ts";
import { server } from "../contract/wire.ts";

const at = server(process.env.OKDRIVER_PGLITE);

if (at === null) describe.skip("pglite (set by tools/matrix/run.ts)", () => void test("real server", () => {}));
else
  test("smoke: login, query, parameter, commit, rollback and a typed error", async () => {
    const pool = createPool({ ...at, max: 1 });
    await pool.query("create table okd_pglite (i int)");
    expect((await pool.query("select 1 as a, $1::text as s", ["x"])).rows).toEqual([{ a: 1, s: "x" }]);
    await pool.transaction(async (tx) => void (await tx.query("insert into okd_pglite values (1)")));
    const boom = new Error("no");
    const failed = pool.transaction(async (tx) => {
      await tx.query("insert into okd_pglite values (2)");
      throw boom;
    });
    expect(await failed.catch((e: unknown) => e)).toBe(boom);
    expect((await pool.query("select i from okd_pglite")).rows).toEqual([{ i: 1 }]);
    expect((await failure(pool.query("selec 1"))).class).toBe("syntax");
    await pool.close();
  });
