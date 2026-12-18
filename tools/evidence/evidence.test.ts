import { describe, expect, test } from "bun:test";
import { formatIssue, validate, checkSchema, type Json } from "../schema/validate.ts";
import { ADR_PATH, CITATION, checkEvidence, evidencePath, findTags, inScope, maskCode, type EvidenceInput, type EvidenceReason, type LoadedDocument, type LoadedEvidence } from "./check.ts";
import { loadEvidence } from "./load.ts";

type Obj = { [key: string]: Json };

const real = loadEvidence();
const realResult = checkEvidence(real.input);

describe("the Evidence Registry of this repository", () => {
  test("the schema is accepted by the checker", () => {
    expect(checkSchema(real.input.schema).map((i) => formatIssue(i))).toEqual([]);
  });

  test("every record parses without a duplicate key and validates", () => {
    expect(real.issues.map((i) => formatIssue(i))).toEqual([]);
    expect(real.input.records.length).toBeGreaterThan(0);
    for (const record of real.input.records) expect(validate(real.input.schema, record.value).map((i) => formatIssue(i))).toEqual([]);
  });

  test("every [V] in scope cites a record, every citation names a record, and no disputed record is cited by an ADR", () => {
    expect(realResult.issues.map((i) => formatIssue(i))).toEqual([]);
  });

  test("every ADR [V] is cited, and the ADR scan covers the ADRs", () => {
    const adrs = real.input.documents.filter((d) => ADR_PATH.test(d.path));
    expect(adrs.length).toBeGreaterThan(50);
    const tagged = adrs.filter((d) => findTags(d.text).length > 0).map((d) => d.path);
    expect(tagged.length).toBeGreaterThan(0);
    for (const adr of adrs) for (const tag of findTags(adr.text)) expect(tag.text).toMatch(CITATION);
  });

  test("records that nothing cites are reported and do not fail (ADR 055)", () => {
    if (realResult.uncited.length > 0) console.warn(`Evidence records cited nowhere: ${realResult.uncited.join(", ")}`);
    expect(Array.isArray(realResult.uncited)).toBe(true);
  });

  test("EV-0002 is cited by ADR 013 and nothing else", () => {
    expect(realResult.citedBy.get("EV-0002")).toEqual(["docs/adr/013-postgresql-protocol-3-0-default-3-2-opt-in.md"]);
  });

  test("research/ and .claude/ are out of scope, other tracked Markdown is in", () => {
    expect(inScope("research/fs-04/results/ledger.md")).toBe(false);
    expect(inScope(".claude/skills/tdd/SKILL.md")).toBe(false);
    expect(inScope("docs/adr/013-x.md")).toBe(true);
    expect(inScope("spec/README.md")).toBe(true);
    expect(inScope("README.md")).toBe(true);
    expect(inScope("spec/evidence/EV-0001.json")).toBe(false);
    expect(real.input.documents.some((d) => d.path.startsWith("research/"))).toBe(false);
  });
});

// A small valid world: two records, one ADR citing one and a feature record citing the other.
const record = (id: string, extra: Obj = {}): LoadedEvidence => ({
  path: evidencePath(id),
  value: {
    format: "okdriver-evidence/1",
    id,
    claim: "A claim.",
    subject: "A product",
    observed: {},
    source: { text: "A source" },
    how_checked: "Not checked.",
    status: "stated",
    reverify: { triggers: ["citing-adr-reopened"] },
    ...extra,
  },
});
const adr = (n: string, text: string): LoadedDocument => ({ path: `docs/adr/${n}-x.md`, text });
const base = (): EvidenceInput => ({
  schema: real.input.schema,
  records: [record("EV-0001"), record("EV-0002")],
  documents: [adr("007", "# 7\n\n## Basis\nA thing [V EV-0001]\n")],
  featureRecords: [{ path: "spec/features/postgres/pipelining.json", value: { evidence: ["EV-0002", "https://example.com/report"] } }],
  trackedFiles: new Set(["research/fs-02/README.md"]),
});
const withInput = (change: (input: EvidenceInput) => void): EvidenceInput => {
  const input = base();
  change(input);
  return input;
};
const named = (input: EvidenceInput): [string, EvidenceReason][] => checkEvidence(input).issues.map((i) => [i.path, i.reason]);
const reasons = (input: EvidenceInput): EvidenceReason[] => checkEvidence(input).issues.map((i) => i.reason);

describe("the check on a small valid world", () => {
  test("passes, and derives who cites each record", () => {
    const result = checkEvidence(base());
    expect(result.issues).toEqual([]);
    expect(result.uncited).toEqual([]);
    expect(Object.fromEntries(result.citedBy)).toEqual({ "EV-0001": ["docs/adr/007-x.md"], "EV-0002": ["spec/features/postgres/pipelining.json"] });
  });

  test("a citation may name several records", () => {
    const input = withInput((i) => i.documents.push(adr("008", "Both [V EV-0001, EV-0002]\n")));
    expect(checkEvidence(input).issues).toEqual([]);
  });
});

describe("planted failures fail with a named reason", () => {
  test("a [V] without a citation", () => {
    const input = withInput((i) => i.documents.push(adr("008", "Line one\nA thing [V]\n")));
    expect(named(input)).toEqual([["docs/adr/008-x.md#L2", "uncited-claim"]]);
  });

  test("a [V] without a citation in another tracked document", () => {
    const input = withInput((i) => i.documents.push({ path: "spec/README.md", text: "[V] it works" }));
    expect(named(input)).toEqual([["spec/README.md#L1", "uncited-claim"]]);
  });

  test("a citation to a missing id", () => {
    const input = withInput((i) => i.documents.push(adr("008", "A thing [V EV-0099]\n")));
    expect(named(input)).toEqual([["docs/adr/008-x.md#L1", "unknown-record"]]);
  });

  test("a malformed citation", () => {
    for (const text of ["[V EV-1]", "[V: EV-0001]", "[V EV-0001 EV-0002]", "[V see the report]", "[V EV-0001,EV-0002]"]) {
      const input = withInput((i) => i.documents.push(adr("008", `x ${text}\n`)));
      expect(reasons(input)).toEqual(["malformed-citation"]);
    }
  });

  test("a duplicate id", () => {
    const input = withInput((i) => i.records.push({ ...record("EV-0001"), path: "spec/evidence/EV-0003.json" }));
    expect(reasons(input)).toContain("duplicate-id");
    expect(reasons(input)).toContain("path-mismatch");
  });

  test("a disputed record cited by an ADR names the ADRs and does not tell anyone to edit them", () => {
    const input = withInput((i) => {
      i.records[0] = record("EV-0001", { status: "disputed", dispute: "The vendor withdrew the claim." });
      i.documents.push(adr("008", "Also [V EV-0001]\n"));
    });
    const issues = checkEvidence(input).issues;
    expect(issues.map((x) => x.reason)).toEqual(["disputed-cited-by-adr"]);
    expect(issues[0]?.path).toBe("spec/evidence/EV-0001.json");
    expect(issues[0]?.message).toContain("docs/adr/007-x.md");
    expect(issues[0]?.message).toContain("docs/adr/008-x.md");
    expect(issues[0]?.message).toContain("new ADR");
  });

  test("a disputed record cited only outside the ADRs passes", () => {
    const input = withInput((i) => {
      i.records[0] = record("EV-0001", { status: "disputed", dispute: "Withdrawn." });
      i.documents = [{ path: "spec/README.md", text: "see [V EV-0001]" }];
    });
    expect(checkEvidence(input).issues).toEqual([]);
  });

  test("an unknown field", () => {
    const input = withInput((i) => {
      i.records[0] = record("EV-0001", { cited_by: ["docs/adr/007-x.md"] });
    });
    expect(named(input)).toEqual([["spec/evidence/EV-0001.json#/cited_by", "unknown-property"]]);
    expect(checkEvidence(input).issues.some((x) => x.reason === "unknown-record")).toBe(false);
  });

  test("a feature record citing a missing evidence id", () => {
    const input = withInput((i) => {
      i.featureRecords = [{ path: "spec/features/postgres/pipelining.json", value: { evidence: ["EV-0042"] } }];
    });
    expect(named(input)).toEqual([["spec/features/postgres/pipelining.json#/evidence/0", "unknown-evidence-id"]]);
  });

  test("a feature record with a malformed registry id", () => {
    const input = withInput((i) => {
      i.featureRecords = [{ path: "spec/features/postgres/pipelining.json", value: { evidence: ["EV-2"] } }];
    });
    expect(reasons(input)).toEqual(["malformed-evidence-id"]);
  });

  test("a missing required field", () => {
    const input = withInput((i) => {
      const value = { ...(i.records[0]?.value as Obj) };
      delete value.how_checked;
      i.records[0] = { path: evidencePath("EV-0001"), value };
    });
    expect(named(input)).toEqual([["spec/evidence/EV-0001.json#/how_checked", "missing-required"]]);
  });
});

describe("the rules between fields", () => {
  const one = (extra: Obj): EvidenceReason[] => reasons(withInput((i) => {
      i.records[0] = record("EV-0001", extra);
      i.documents = [];
      i.featureRecords = [];
    }));

  test("disputed needs a dispute text, and only disputed has one", () => {
    expect(one({ status: "disputed" })).toEqual(["dispute-missing"]);
    expect(one({ dispute: "Why." })).toEqual(["dispute-on-non-disputed"]);
  });

  test("stated has no observed date, verified has one", () => {
    expect(one({ observed: { date: "2026-12-17" } })).toEqual(["stated-with-observed-date"]);
    expect(one({ status: "verified" })).toEqual(["verified-without-observed-date"]);
    expect(one({ status: "verified", observed: { date: "2026-12-17" } })).toEqual([]);
  });

  test("a date must be a calendar date", () => {
    expect(one({ status: "verified", observed: { date: "2026-13-01" } })).toEqual(["pattern-mismatch"]);
  });

  test("the product-major-release trigger names its product, and only it does", () => {
    expect(one({ reverify: { triggers: ["product-major-release"] } })).toEqual(["reverify-product-missing"]);
    expect(one({ reverify: { triggers: ["citing-adr-reopened"], product: "X" } })).toEqual(["reverify-product-unused"]);
    expect(one({ reverify: { triggers: ["product-major-release"], product: "X" } })).toEqual([]);
    expect(one({ reverify: { triggers: [] } })).toEqual(["too-few-items"]);
  });

  test("a repo_path must be a tracked file", () => {
    expect(one({ source: { text: "s", repo_path: "research/fs-02/README.md" } })).toEqual([]);
    expect(one({ source: { text: "s", repo_path: "research/nope.md" } })).toEqual(["source-path-missing"]);
  });

  test("a record cited nowhere is reported and does not fail", () => {
    const input = withInput((i) => i.records.push(record("EV-0003")));
    const result = checkEvidence(input);
    expect(result.issues).toEqual([]);
    expect(result.uncited).toEqual(["EV-0003"]);
  });
});

describe("what counts as a tag", () => {
  test("code is not a claim", () => {
    const text = "Use `[V]` for a claim.\n\n```md\n[V] in a fence\n```\n\n~~~\n[V]\n~~~\n\nA real one [V] here.\n";
    expect(findTags(text)).toEqual([{ text: "[V]", line: 11 }]);
    expect(maskCode(text).length).toBe(text.length);
  });

  test("a longer fence is closed only by a fence at least as long", () => {
    expect(findTags("````\n```\n[V]\n```\n````\n[V]\n")).toEqual([{ text: "[V]", line: 6 }]);
  });

  test("words that start with V are not tags", () => {
    expect(findTags("[V1] [Value] [VERIFIED] [V](link-text-only)")).toEqual([]);
  });

  test("an open backtick is not code", () => {
    expect(findTags("a ` [V]\n")).toEqual([{ text: "[V]", line: 1 }]);
  });

  test("a tag on a later line reports that line", () => {
    expect(findTags("a\nb\nc [V EV-0001]\n")).toEqual([{ text: "[V EV-0001]", line: 3 }]);
  });
});
