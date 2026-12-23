// The harness: `bun test ./checks.ts` in this folder. Not named *.test.ts, so the repository's `bun test` does not
// pick it up: it needs this folder's dependencies. It uses the recorded PostgreSQL answers in results/oracle.json.
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { render } from "./api/core.ts";
import { sql } from "./api/postgres.ts";
import cases from "./corpus/manifest.ts";
import { countPlaceholders, findings, ready } from "./extractor/validate.ts";
import { matches, record, score } from "./scripts/score.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const truth = JSON.parse(read("results/oracle.json"));

test("rules.json is the hashed one", () => {
  expect(createHash("sha256").update(read("rules.json")).digest("hex")).toBe(read("results/rules.sha256").split(" ")[0]!);
});

test("every corpus statement has a recorded PostgreSQL answer", async () => {
  for (const s of [...(await record()).values()].flat()) if (s.engine === "postgres") expect(truth[s.text]).toBeDefined();
});

test("marked API: no misreport, no false error, the one known miss", async () => {
  const r = await score("marked", truth);
  expect(r.rows.length).toBe(cases.length);
  expect(r.totals).toMatchObject({ misreports: 0, falseErrors: 0, extractRefused: 0, refuseReported: 0 });
  expect(r.rows.filter((x) => x.missed.length).map((x) => x.fn)).toEqual(["onlyWhenBoth"]);
});

test("unmarked API: trusting unknown slots misreports, refusing them loses coverage", async () => {
  expect((await score("unmarked-optimistic", truth)).totals.misreports).toBeGreaterThan(0);
  const strict = (await score("unmarked-strict", truth)).totals;
  expect(strict.misreports).toBe(0);
  expect(strict.extractRefused).toBeGreaterThan(0);
});

test("the runtime refuses a fragment in a bare slot", () => {
  const inner = sql`1`;
  expect(() => sql`select ${inner as never}`).toThrow("sql.use");
  expect(() => sql`select ${undefined as never}`).toThrow();
  expect(render(sql`select ${sql.use(inner)}, ${2}`).text).toBe("select 1, $1");
});

test("the instruments fail on planted faults", async () => {
  await ready;
  const statement = render(sql`select ${1}, ${2}`);
  const shape = [{ k: "text", s: "select " }, { k: "param" }, { k: "text", s: ", " }, { k: "param" }] as const;
  expect(matches(shape, statement)).toBe(true);
  expect(matches(shape.slice(0, 2), statement)).toBe(false);
  expect(matches(shape, { ...statement, values: [1] })).toBe(false);
  expect(countPlaceholders("select '?' as a, ? -- ?", "mysql")).toBe(1);
  expect(findings([{ k: "text", s: "select nope from users" }], "postgres", JSON.parse(read("schema/snapshot.json")))).toHaveLength(1);
});
