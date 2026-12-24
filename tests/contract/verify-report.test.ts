// The committed reports have the form of spec/conformance-report.schema.json, and each Markdown table is
// the one its JSON document generates.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkSchema, validate, type Json } from "../../tools/schema/validate.ts";
import { renderMarkdown, type Report } from "../../src/verify/index.ts";

const root = join(import.meta.dir, "../..");
const results = join(root, "conformance/results");
const read = (path: string): string => readFileSync(path, "utf8");
const schema = JSON.parse(read(join(root, "spec/conformance-report.schema.json")));

describe("conformance reports", () => {
  test("the schema is one the checker accepts", () => {
    expect(checkSchema(schema)).toEqual([]);
  });

  const reports = readdirSync(results);
  test("there is a report", () => expect(reports.length).toBeGreaterThan(0));

  for (const name of reports) {
    test(`${name}: the document is valid and the Markdown is made from it`, () => {
      const report = JSON.parse(read(join(results, name, "report.json"))) as Report;
      expect(validate(schema, report as unknown as Json)).toEqual([]);
      expect(read(join(results, name, "report.md"))).toBe(renderMarkdown(report));
    });
  }
});
