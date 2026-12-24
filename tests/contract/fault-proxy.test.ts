// The fixed set of the fault runs on real servers, and the replay of a seed (tools/fault-proxy). The full
// sweep and the random seeds run by .github/workflows/fault.yml. Variables as in postgres.test.ts.
import { describe, expect, test } from "bun:test";
import { planFromSeed, type Plan } from "../../tools/fault-proxy/plan.ts";
import { describeFinding, isKnown } from "./fault-run.ts";
import { fixedSet, openGround, resolve, runScript, serverAt, stableCounters, STEPS, ENGINES, type Ground, type Report } from "./fault-script.ts";
import { serverVariable } from "./wire.ts";

// Named here too because the version matrix picks the files of an engine by these names (tools/matrix/run.ts).
for (const name of ["OKDRIVER_PG", "OKDRIVER_MYSQL", "OKDRIVER_MARIADB"]) serverVariable(name);

/** Passed to the run that a red replay needs: the plan and how to run it again. */
const clean = (engine: (typeof ENGINES)[number], plan: Plan, report: Report): string =>
  report.violations.length === 0 && report.fired !== undefined
    ? ""
    : describeFinding(engine, { plan, delivered: [], violations: report.violations, ends: report.ends }) + (report.fired === undefined ? "\n  the position was not reached" : "");

for (const engine of ENGINES) {
  if (serverAt(engine) === null) {
    describe.skip(`fault proxy: ${engine}`, () => void test("real server", () => {}));
    continue;
  }
  describe(`fault proxy: ${engine}`, () => {
    let ground: Ground;
    let base: Report;
    const open = async (): Promise<void> => {
      if (base !== undefined) return;
      ground = await openGround(engine);
      await stableCounters(ground);
      base = await runScript(ground);
    };

    test("without a fault the script passes every check", async () => {
      await open();
      expect(base.violations).toEqual([]);
    }, 30_000);

    test("the fixed set holds every fault kind and every step", () => {
      const set = fixedSet(engine);
      expect(new Set(set.map((n) => n.fault.kind)).size).toBe(5);
      expect(new Set(set.map((n) => n.label.split(":")[0]))).toEqual(new Set(STEPS));
    });

    for (const named of fixedSet(engine)) {
      const where = `${named.fault.kind} ${named.direction} at ${named.label}, message ${named.message}, offset ${named.offset}${named.connection ? ", cancel connection" : ""}`;
      test(where, async () => {
        await open();
        const plan = resolve(named, base);
        expect(clean(engine, plan, await runScript(ground, plan))).toBe("");
      }, 60_000);
    }

    // The acceptance of the task: one seed, the same plan, the same bytes before the fault.
    test("a seed replays: the same plan and the same bytes delivered before the fault, twice", async () => {
      await open();
      const seeds = [];
      // Seeds whose plan cuts the stream: what is delivered then ends there.
      for (let seed = 1; seeds.length < 3; seed++) {
        const plan = planFromSeed(seed, base.shape);
        if (plan.fault.kind === "close" || plan.fault.kind === "reset") seeds.push(seed);
      }
      for (const seed of seeds) {
        const runs: [Plan, Report["fired"]][] = [];
        for (let i = 0; i < 2; i++) {
          const plan = planFromSeed(seed, base.shape);
          const report = await runScript(ground, plan);
          expect(clean(engine, plan, report)).toBe("");
          runs.push([plan, report.fired]);
        }
        expect(runs[1]!).toEqual(runs[0]!);
      }
      await ground.observer.close();
    }, 120_000);
  });
}

// Keeps the open finding out of the nightly run's failures, and nothing else.
describe("fault proxy: the known finding", () => {
  const finding = { plan: { connection: 0, direction: "up" as const, at: { message: 2, offset: 0 }, fault: { kind: "silence" as const } }, delivered: ["startup", "P"], violations: [{ check: "settles" as const, step: "login" as const, detail: "" }], ends: {} };

  test("is a PostgreSQL silence upward, behind a Parse with no Sync, that does not settle", () => {
    expect(isKnown("postgres", finding)).toBe(true);
    expect(isKnown("mysql", finding)).toBe(false);
    expect(isKnown("postgres", { ...finding, delivered: ["startup", "P", "S"] })).toBe(false);
    expect(isKnown("postgres", { ...finding, violations: [...finding.violations, { check: "outcome" as const, step: "write" as const, detail: "" }] })).toBe(false);
  });
});
