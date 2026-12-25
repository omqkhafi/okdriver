import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { failing, parseJunit, rows, skipReason, table, type Result, type Target } from "./report.ts";

const targets = (JSON.parse(readFileSync(join(import.meta.dir, "targets.json"), "utf8")) as { targets: Target[] }).targets;

const result = (id: string, status: Result["status"] = "passed"): Result => ({ id, status, server: "s 1.0", passed: 1, failed: status === "failed" ? 1 : 0, skipped: {}, known: [], failures: [] });

test("a supported target or a pooler that failed or is missing fails the run, a past-eol one does not", () => {
  const all = targets.map((t) => result(t.id, t.blocked === undefined ? "passed" : "blocked"));
  expect(failing(rows(targets, all))).toEqual([]);
  for (const t of targets) {
    const shown = t.level === "past-eol" ? [] : [t.id];
    expect(failing(rows(targets, all.filter((r) => r.id !== t.id)))).toEqual(shown);
    expect(failing(rows(targets, all.map((r) => (r.id === t.id ? result(t.id, "failed") : r))))).toEqual(shown);
  }
  expect(table(rows(targets, []))).toContain("**missing**");
});

test("blocked counts only where the data file expects it", () => {
  const one = targets.filter((t) => t.id === "pgdog");
  expect(failing(rows(one, [result("pgdog", "blocked")]))).toEqual(["pgdog"]);
});

test("every image is pinned, every server says where its end of life is stated, and past-eol has a date", () => {
  expect(new Set(targets.map((t) => t.id)).size).toBe(targets.length);
  for (const t of targets) {
    if (t.image !== undefined) expect(t.image).toMatch(/@sha256:[0-9a-f]{64}$/);
    if (t.kind === "server") expect(t.eolSource).toStartWith("https://");
    if (t.level === "past-eol") expect(typeof t.eol).toBe("string");
    if (t.kind === "pooler") expect(targets.find((b) => b.id === t.backend)?.kind).toBe("server");
  }
});

test("the images of the pull request jobs are targets of the matrix", () => {
  const ci = readFileSync(join(import.meta.dir, "../../.github/workflows/ci.yml"), "utf8");
  const used = [...ci.matchAll(/(?:postgres|mysql|mariadb):[\d.]+(@sha256:[0-9a-f]{64})/g)].map((m) => m[1]!);
  expect(used.length).toBeGreaterThan(0);
  for (const digest of used) expect(targets.some((t) => t.image?.endsWith(digest))).toBe(true);
});

test("JUnit cases, and why a test of a server target may be skipped", () => {
  const xml = `<testsuites><testsuite><testcase name="a &quot;b&quot; &gt; c" classname="contract: mysql" file="f" line="1" />
<testcase name="d" classname="contract: postgres" file="f"><skipped /></testcase>
<testcase name="e" classname="x" file="f"><failure type="AssertionError">boom</failure></testcase></testsuite></testsuites>`;
  const cases = parseJunit(xml);
  expect(cases.map((c) => [c.name, c.outcome])).toEqual([['a "b" > c', "passed"], ["d", "skipped"], ["e", "failed"]]);
  expect(skipReason("mysql", cases[1]!)).toBe("another engine's suite (postgres)");
  // Its own engine, or no engine at all: that is not a reason.
  expect(skipReason("postgres", cases[1]!)).toBeNull();
  expect(skipReason("mysql", cases[2]!)).toBeNull();
  // No server target starts a libSQL server: the CI job `contract` does.
  expect(skipReason("postgres", { ...cases[1]!, name: "libsql: an abort", suite: "waits" })).toBe("another engine's suite (libsql)");
});
