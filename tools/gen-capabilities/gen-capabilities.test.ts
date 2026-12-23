import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Json } from "../schema/validate.ts";
import { REPO_ROOT } from "../gen-matrix/load.ts";
import { outputPath, readClaims, render } from "./generate.ts";
import { generate } from "./index.ts";

const evidence = new Map([
  ["EV-0001", "stated"],
  ["EV-0002", "disputed"],
]);
const record = (capabilities: Json, feature = "query-cancellation") => ({ path: "r.json", value: { engine: "postgres", feature, capabilities } as Json });
const cancel = (value: Json, ids: Json = ["EV-0001"]) => ({ cancel: { value, evidence: ids } });

describe("generated files", () => {
  test("each entry's file is what the generator writes: an edit by hand fails", () => {
    for (const [path, content] of Object.entries(generate())) expect([path, readFileSync(join(REPO_ROOT, path), "utf8")]).toEqual([path, content]);
  });
});

describe("claims", () => {
  test("a claim with evidence is taken; what nothing claims is the weakest value", () => {
    const { issues, byEngine } = readClaims([record(cancel("server-request"))], evidence);
    expect(issues).toEqual([]);
    const text = render("postgres", byEngine.get("postgres")!);
    expect(text).toContain('cancel: "server-request",');
    expect(text).toContain('namedStatements: "none",');
    expect(text).toContain("listen: false,");
    expect(render("sqlite", byEngine.get("sqlite")!)).toContain('cancel: "none",');
    expect(outputPath("sqlite")).toBe("src/entry/sqlite/capabilities.ts");
  });

  test.each([
    ["unknown-capability", record({ teleport: { value: true, evidence: ["EV-0001"] } })],
    ["not-a-claim", record({ cancel: "server-request" })],
    ["wrong-record", record(cancel("server-request"), "transactions")],
    ["bad-value", record(cancel("sometimes"))],
    ["bad-value", record({ tlsModes: { value: ["disable"], evidence: ["EV-0001"] } }, "tls")],
    ["no-evidence", record(cancel("server-request", []))],
    ["unknown-evidence", record(cancel("server-request", ["EV-9999"]))],
    ["disputed-evidence", record(cancel("server-request", ["EV-0002"]))],
  ] as const)("%s", (reason, planted) => {
    expect(readClaims([planted], evidence).issues.map((i) => i.reason)).toEqual([reason]);
  });

  test("claimed-twice", () => {
    const twice = [record(cancel("server-request")), record(cancel("none"))];
    expect(readClaims(twice, evidence).issues.map((i) => i.reason)).toEqual(["claimed-twice"]);
  });
});
