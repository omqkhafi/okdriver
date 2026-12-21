import { describe, expect, test } from "bun:test";
import { flags, grewPast, render, THRESHOLDS, type Measures } from "./report.ts";

const base: Measures = { tarballBytes: 10_000, tarballFiles: 4, runtimeDependencies: [] };

describe("grewPast", () => {
  test("needs both the absolute and the relative floor", () => {
    expect(grewPast(10_000, 10_300, THRESHOLDS.bytes)).toBe(true); // +300 B, +3%
    expect(grewPast(10_000, 10_200, THRESHOLDS.bytes)).toBe(false); // +200 B: under 256 B
    expect(grewPast(100_000, 100_300, THRESHOLDS.bytes)).toBe(false); // +300 B but 0.3%
    expect(grewPast(10_000, 10_256, THRESHOLDS.bytes)).toBe(false); // exactly 256 B is not over
  });
  test("module count uses +3 and 5%", () => {
    expect(grewPast(40, 43, THRESHOLDS.modules)).toBe(false); // +3 is not over 3
    expect(grewPast(40, 44, THRESHOLDS.modules)).toBe(true); // +4, 10%
    expect(grewPast(200, 204, THRESHOLDS.modules)).toBe(false); // +4, 2%
  });
  test("shrinking is never flagged", () => {
    expect(grewPast(10_000, 5_000, THRESHOLDS.bytes)).toBe(false);
  });
});

describe("flags", () => {
  test("a new runtime dependency is flagged, an existing one is not", () => {
    const withDep = { ...base, runtimeDependencies: ["a"] };
    expect(flags(base, withDep)).toEqual(["new runtime dependency: a"]);
    expect(flags(withDep, withDep)).toEqual([]);
  });
  test("a shrinking tarball produces no flag", () => {
    expect(flags(base, { ...base, tarballBytes: 1 })).toEqual([]);
  });
});

describe("render", () => {
  test("every skipped measurement is a line, and an absent baseline says so", () => {
    const md = render({ measures: base, skipped: ["X: reason, skipped."], flagged: undefined, baselineNote: "no baseline" });
    expect(md).toContain("- X: reason, skipped.");
    expect(md).toContain("Not evaluated: no baseline");
    expect(md).toContain("| Package tarball | 10000 B, 4 files |");
  });
});
