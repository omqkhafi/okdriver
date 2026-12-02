import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readJson } from "../schema/meta.ts";
import { checkSchema, formatIssue, type Json } from "../schema/validate.ts";
import { checkContract, type ContractReason } from "./check.ts";

const ROOT = resolve(import.meta.dir, "../..");
const SCHEMA = readJson(join(ROOT, "spec/contract.schema.json"));
const SAMPLE_DIR = join(ROOT, "spec/samples");
const sampleFiles = readdirSync(SAMPLE_DIR).filter((name) => name.endsWith(".json")).sort();

type Doc = { [key: string]: any }; // test documents are edited freely, then checked
const sample = (name: string): Doc => structuredClone(readJson(join(SAMPLE_DIR, name))) as Doc;
const named = (doc: Doc): [string, ContractReason][] => checkContract(SCHEMA, doc as Json).map((i) => [i.path, i.reason]);

describe("the schema validates itself and the sample contracts", () => {
  test("contract.schema.json is a schema the checker accepts", () => {
    expect(checkSchema(SCHEMA).map((i) => formatIssue(i))).toEqual([]);
  });

  test("there are samples", () => {
    expect(sampleFiles).toEqual(["error-fields.sample.json", "outcomes.sample.json", "result-modes.sample.json"]);
  });

  for (const name of sampleFiles) {
    test(`${name} is valid`, () => {
      expect(checkContract(SCHEMA, readJson(join(SAMPLE_DIR, name))).map((i) => formatIssue(i))).toEqual([]);
    });
  }
});

describe("the samples are marked as samples and stay honest", () => {
  for (const name of sampleFiles) {
    test(`${name}: status, title and ADR and evidence links`, () => {
      const doc = sample(name);
      expect(doc.status).toBe("sample");
      expect(doc.title).toStartWith("SAMPLE: ");
      expect(doc.description).toContain("It is not the Driver Contract.");
      for (const behaviour of doc.behaviours) {
        for (const adr of behaviour.adrs) {
          expect(readdirSync(join(ROOT, "docs/adr")).some((file) => file.startsWith(`${adr}-`))).toBe(true);
        }
        for (const path of behaviour.evidence) expect(existsSync(join(ROOT, path))).toBe(true);
      }
    });
  }
});

describe("planted invalid documents fail with a named reason", () => {
  test("a missing required field", () => {
    const doc = sample("result-modes.sample.json");
    delete doc.behaviours[0].observable;
    expect(named(doc)).toEqual([["/behaviours/0/observable", "missing-required"]]);
    const noVersion = sample("result-modes.sample.json");
    delete noVersion.contractVersion;
    expect(named(noVersion)).toEqual([["/contractVersion", "missing-required"]]);
  });

  test("an unknown field", () => {
    const doc = sample("result-modes.sample.json");
    doc.behaviours[0].priority = "high";
    expect(named(doc)).toEqual([["/behaviours/0/priority", "unknown-property"]]);
    const top = sample("result-modes.sample.json");
    top.owner = "someone";
    expect(named(top)).toEqual([["/owner", "unknown-property"]]);
  });

  test("a bad version string", () => {
    for (const bad of ["1.0", "v1.0.0", "01.0.0", "1.0.0-rc.1", "1.0.0+build", "1.x.0", ""]) {
      const doc = sample("result-modes.sample.json");
      doc.contractVersion = bad;
      expect(named(doc)).toEqual([["/contractVersion", "pattern-mismatch"]]);
    }
    const doc = sample("result-modes.sample.json");
    doc.behaviours[0].since = "1.0";
    expect(named(doc)).toEqual([["/behaviours/0/since", "pattern-mismatch"]]);
  });

  test("a wrong type", () => {
    const doc = sample("result-modes.sample.json");
    doc.behaviours[0].evidence = "research/fs-01/README.md";
    expect(named(doc)).toEqual([["/behaviours/0/evidence", "type-mismatch"]]);
    const version = sample("result-modes.sample.json");
    version.contractVersion = 1;
    expect(named(version)).toEqual([["/contractVersion", "type-mismatch"]]);
  });

  test("a duplicate behaviour id", () => {
    const doc = sample("error-fields.sample.json");
    doc.behaviours[1].id = doc.behaviours[0].id;
    expect(named(doc)).toEqual([["/behaviours/1/id", "duplicate-behaviour-id"]]);
  });

  test("other shape failures: enum, empty list, duplicate list entry, bad id, bad ADR number, wrong format", () => {
    const doc = sample("result-modes.sample.json");
    doc.status = "final";
    doc.behaviours[0].checks = [];
    doc.behaviours[0].applies.engines = ["postgres", "postgres"];
    doc.behaviours[0].id = "Result.Modes";
    doc.behaviours[0].adrs = ["17"];
    doc.format = "okdriver-contract/2";
    expect(named(doc).sort()).toEqual([
      ["/behaviours/0/adrs/0", "pattern-mismatch"],
      ["/behaviours/0/applies/engines/1", "duplicate-items"],
      ["/behaviours/0/checks", "too-few-items"],
      ["/behaviours/0/id", "pattern-mismatch"],
      ["/format", "const-mismatch"],
      ["/status", "enum-mismatch"],
    ]);
  });
});

describe("rules a schema cannot express", () => {
  test("the id starts with the area", () => {
    const doc = sample("result-modes.sample.json");
    doc.behaviours[0].area = "outcomes";
    expect(named(doc)).toEqual([["/behaviours/0/id", "id-area-mismatch"]]);
  });

  test("an engine the document does not declare", () => {
    const doc = sample("result-modes.sample.json");
    doc.behaviours[0].applies.engines.push("libsql");
    expect(named(doc)).toEqual([["/behaviours/0/applies/engines/4", "unknown-engine"]]);
  });

  test("an identical behaviour has no forks", () => {
    const doc = sample("result-modes.sample.json");
    doc.behaviours[0].applies.forks = [{ engine: "postgres", statement: "x" }];
    expect(named(doc)).toEqual([["/behaviours/0/applies/forks", "fork-mismatch"]]);
  });

  test("a forked behaviour has exactly one fork per listed engine", () => {
    const missing = sample("outcomes.sample.json");
    missing.behaviours[1].applies.forks.pop();
    expect(named(missing)).toEqual([["/behaviours/1/applies/forks", "fork-mismatch"]]);

    const none = sample("outcomes.sample.json");
    delete none.behaviours[1].applies.forks;
    expect(named(none)).toEqual([["/behaviours/1/applies", "fork-mismatch"]]);

    const repeated = sample("outcomes.sample.json");
    repeated.behaviours[1].applies.forks[1].engine = "postgres";
    expect(named(repeated).map(([, reason]) => reason)).toEqual(["fork-mismatch", "fork-mismatch"]);

    const foreign = sample("outcomes.sample.json");
    foreign.behaviours[1].applies.engines = ["postgres"];
    expect(named(foreign).every(([, reason]) => reason === "fork-mismatch")).toBe(true);
  });

  test("a shared test only for an identical behaviour", () => {
    const doc = sample("outcomes.sample.json");
    doc.behaviours[1].checks[0].method = "shared-test";
    expect(named(doc)).toEqual([["/behaviours/1/checks/0/method", "shared-test-on-forked"]]);
  });

  test("version order: since and deprecation.since lie within the document's version", () => {
    const later = sample("result-modes.sample.json");
    later.behaviours[0].since = "0.1.0";
    expect(named(later)).toEqual([["/behaviours/0/since", "version-order"]]);

    const early = sample("result-modes.sample.json");
    early.contractVersion = "1.2.0";
    early.behaviours[0].since = "1.1.0";
    early.behaviours[0].deprecation = { since: "1.0.0", warning: "w", migration: "m" };
    expect(named(early)).toEqual([["/behaviours/0/deprecation/since", "version-order"]]);

    const future = sample("result-modes.sample.json");
    future.contractVersion = "1.2.0";
    future.behaviours[0].since = "1.1.0";
    future.behaviours[0].deprecation = { since: "1.3.0", warning: "w", migration: "m" };
    expect(named(future)).toEqual([["/behaviours/0/deprecation/since", "version-order"]]);
  });

  test("versions compare as numbers, not as text", () => {
    const doc = sample("result-modes.sample.json");
    doc.contractVersion = "1.10.0";
    doc.behaviours[0].since = "1.9.0";
    expect(named(doc)).toEqual([]);
  });
});

describe("optional parts are accepted", () => {
  test("a deprecated behaviour with its migration note and warning, and output types", () => {
    const doc = sample("result-modes.sample.json");
    doc.contractVersion = "1.3.0";
    doc.status = "published";
    doc.behaviours[0].since = "1.0.0";
    doc.behaviours[0].deprecation = { since: "1.3.0", warning: "Row mode X is deprecated.", migration: "Select row mode Y instead." };
    doc.behaviours[0].observable.outputTypes = ["Row"];
    expect(named(doc)).toEqual([]);
  });

  test("a deprecation needs all three of since, warning and migration", () => {
    const doc = sample("result-modes.sample.json");
    doc.behaviours[0].deprecation = { since: "0.0.0", warning: "w" };
    expect(named(doc)).toEqual([["/behaviours/0/deprecation/migration", "missing-required"]]);
  });
});

describe("the versioning rules are written once and read the same everywhere", () => {
  const block = (text: string): string => {
    const match = /<!-- versioning-rules:start -->\n([\s\S]*?)\n<!-- versioning-rules:end -->/.exec(text);
    if (match === null) throw new Error("no versioning-rules block");
    return (match[1] as string).trim();
  };
  const adr = (): string => {
    const file = readdirSync(join(ROOT, "docs/adr")).find((name) => name.startsWith("053-"));
    if (file === undefined) throw new Error("ADR 053 is missing");
    return readFileSync(join(ROOT, "docs/adr", file), "utf8");
  };

  test("spec/README.md and the ADR carry the same text", () => {
    const readme = block(readFileSync(join(ROOT, "spec/README.md"), "utf8"));
    expect(readme.length).toBeGreaterThan(0);
    expect(block(adr())).toBe(readme);
  });

  test("the ADR is Proposed", () => {
    expect(adr()).toMatch(/^## Status\n\nProposed\b/m);
  });
});
