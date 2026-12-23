// Turso Database in process: the real binding, a database file, and `bun:sqlite` reading it afterwards.
import { afterAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { connect } from "@tursodatabase/database";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { capabilities, createPool, type TursoConnect, type TursoDatabase } from "../../src/entry/turso/index.ts";
import { classify } from "../../src/engines/sqlite-service/turso-errors.ts";
import { KEPT, KEPT_ROWS, serviceSuite } from "./service.ts";

const dir = mkdtempSync(join(tmpdir(), "okdriver-turso-"));
const path = join(dir, "service.db");
const open: TursoConnect = () => connect(path) as unknown as Promise<TursoDatabase>;

serviceSuite({ name: "turso", open: (o) => createPool({ ...o, connect: open }), declared: capabilities, namesBatchIndex: true });

describe("contract: turso", () => {
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("service.committed-rows-are-in-the-database: another reader sees them", () => {
    const db = new Database(path);
    expect(db.query(`select a from ${KEPT} order by a`).values().map((r) => Number(r[0]))).toEqual([...KEPT_ROWS]);
    db.close();
  });

  // The shim reads English prose: this fails when the binding words a failure differently.
  test("service.error-class-from-message: the binding's messages are the ones the shim reads", async () => {
    const db = (await connect(join(dir, "shim.db"), { defaultQueryTimeout: 50 } as never)) as unknown as TursoDatabase;
    const thrown = async (work: () => unknown): Promise<unknown> => {
      try {
        await work();
      } catch (e) {
        return e;
      }
      throw new Error("expected a failure");
    };
    const all = async (sql: string) => (await db.prepare(sql)).all([]);
    await db.exec("create table t (a integer unique, b integer not null check (b > 0))");
    await db.exec("insert into t values (1, 1)");
    for (const sql of ["insert into t values (1, 1)", "insert into t values (2, null)", "insert into t values (3, 0)"]) {
      expect([sql, classify(await thrown(() => db.exec(sql))).class]).toEqual([sql, "constraint"]);
    }
    for (const sql of ["selec 1", "select * from nope", "select nope from t"]) expect([sql, classify(await thrown(() => db.prepare(sql))).class]).toEqual([sql, "syntax"]);
    const slow = "with recursive n(i) as (select 1 union all select i + 1 from n where i < 100000000) select count(*) from n";
    expect(classify(await thrown(() => all(slow))).class).toBe("timeout");
    await db.close();

    const holder = (await open()) as TursoDatabase;
    const waiter = (await open()) as TursoDatabase;
    await holder.exec("create table if not exists held (a)");
    await holder.exec("BEGIN IMMEDIATE");
    expect(classify(await thrown(() => waiter.exec("BEGIN IMMEDIATE"))).class).toBe("timeout");
    await holder.exec("ROLLBACK");
    await holder.close();
    await waiter.close();
  });
});
