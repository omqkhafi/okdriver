// Every check of the fault runs can fail: each passes on the driver and fails with one defect planted
// around it, as verify-faults.test.ts does for src/verify. On PostgreSQL; the judge is one for the three.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import type { Plan } from "../../tools/fault-proxy/plan.ts";
import { PLANTED, planOf } from "./fault-plants.ts";
import { openGround, runScript, serverAt, type Check, type Ground, type Report } from "./fault-script.ts";
import { serverVariable } from "./wire.ts";

serverVariable("OKDRIVER_PG");

const at = serverAt("postgres");

describe.skipIf(at === null)("fault proxy: planted faults", () => {
  let ground: Ground;
  let clean: Report;
  beforeAll(async () => {
    ground = await openGround("postgres", 1);
    clean = await runScript(ground);
  }, 30_000);
  afterAll(async () => ground?.observer.close());

  for (const { what, check, under, plant } of PLANTED) {
    test(`${check} fails when ${what}`, async () => {
      if (check === "unhandled") {
        const child = Bun.spawn(["bun", fileURLToPath(new URL("fault-plants.ts", import.meta.url)), check], { stdout: "pipe", stderr: "inherit" });
        const seen = JSON.parse(await new Response(child.stdout).text()) as { without: Check[]; with: Check[] };
        expect(seen.without).toEqual([]);
        return expect(seen.with).toContain(check);
      }
      const plan = planOf(under, clean);
      expect((await runScript(ground, plan)).violations).toEqual([]);
      const planted = await runScript(ground, plan, plant);
      expect(planted.violations.map((v) => v.check)).toContain(check);
    }, 60_000);
  }

  test("every check of the judge has a planted fault", () => {
    const all: Record<Check, true> = { settles: true, deadline: true, outcome: true, rows: true, "not-reused": true, recovers: true, unhandled: true, unchanged: true };
    expect(new Set(PLANTED.map((p) => p.check))).toEqual(new Set(Object.keys(all) as Check[]));
  });

  test("the comparison of a replay sees one byte more delivered", async () => {
    const plan: Plan = { connection: 0, direction: "down", at: { message: 3, offset: 0 }, fault: { kind: "close" } };
    const [first, again, later] = [await runScript(ground, plan), await runScript(ground, plan), await runScript(ground, { ...plan, at: { message: 3, offset: 1 } })];
    expect(again.fired).toEqual(first.fired);
    expect(later.fired).not.toEqual(first.fired);
  }, 60_000);
});
