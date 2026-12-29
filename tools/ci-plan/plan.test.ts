// The planner of ADR 078: the fixtures of its rules, the two guards that keep the rules complete, the
// verdict of the final jobs, and the wiring of the workflows.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import allocJobs from "./alloc-jobs.json" with { type: "json" };
import { gate } from "./gate.ts";
import { closure, worktree, type Change, type Module, type Tree } from "./graph.ts";
import { allocCells, lockChange, modeOf, outputs, plan, ROOT, summary, type Mode, type Plan } from "./plan.ts";
import { READS } from "./rules.ts";

const head = worktree(ROOT);
const ci = head.read(".github/workflows/ci.yml")!;

/** `tree` with some files changed; `undefined` removes one. */
function overlay(tree: Tree, edits: Record<string, string | undefined>): Tree {
  const files = new Set(tree.files);
  for (const [path, text] of Object.entries(edits)) if (text === undefined) files.delete(path);
  else files.add(path);
  return { files, read: (path) => (path in edits ? edits[path] : tree.read(path)) };
}

const modified = (...paths: string[]): Change[] => paths.map((path) => ({ status: "modified", path }));
const planned = (changes: Change[], options: { mode?: Mode; head?: Tree; base?: Tree } = {}): Plan => plan({ mode: options.mode ?? "pr", why: "", changes, head: options.head ?? head, base: options.base ?? head });

const jobs = (p: Plan): string[] => [...p.jobs].sort();
const allocEngines = (p: Plan): string[] => [...new Set(allocCells(p).map((c) => c.engine))];

describe("fixtures", () => {
  test("documents only: the checks that read documents, and nothing with a server", () => {
    const p = planned(modified("docs/adr/076-login-behind-a-proxy.md", "README.md"));
    expect(p.typecheck).toBe(false);
    expect(p.tests).toEqual(["tools/contract/contract.test.ts", "tools/evidence/evidence.test.ts"]);
    expect(p.servers).toEqual([]);
    // README.md is in the tarball.
    expect(jobs(p)).toEqual(["pack"]);
    expect(outputs(p).contract).toBe("false");
    expect(outputs(p).alloc).toBe("false");
  });

  test("one engine of the MySQL family: MySQL and MariaDB, no PostgreSQL", () => {
    const p = planned(modified("src/engines/mysql-family/core.ts"));
    expect(p.servers).toEqual(["mysql", "mariadb"]);
    expect(p.conformance).toEqual(["mysql", "mariadb"]);
    expect(p.fault).toEqual(["mysql", "mariadb"]);
    expect(allocEngines(p)).toEqual(["mysql", "mariadb"]);
    expect(jobs(p)).not.toContain("pack");
    expect(jobs(p)).not.toContain("bun");
    // The simulator, which those jobs run, loads this engine (ADR 077).
    expect(jobs(p)).toContain("node");
    expect(jobs(p)).toContain("workerd");
    expect(p.tests).toContain("tests/contract/mysql.test.ts");
    expect(p.tests).toContain("tests/contract/session-conditions.test.ts");
    expect(p.tests).not.toContain("tests/contract/postgres.test.ts");
    // Its only server is PostgreSQL's: not run again where servers are.
    expect(p.contractTests).not.toContain("tests/contract/fault-proxy-faults.test.ts");
  });

  test("PostgreSQL only", () => {
    const p = planned(modified("src/engines/postgres/core.ts"));
    expect(p.servers).toEqual(["postgres"]);
    expect(allocEngines(p)).toEqual(["postgres"]);
    expect(p.tests).not.toContain("tests/contract/mysql.test.ts");
  });

  test("embedded SQLite: no server and no allocation cell", () => {
    const p = planned(modified("src/engines/sqlite/index.ts"));
    expect(p.servers).toEqual([]);
    expect(p.conformance).toEqual(["sqlite"]);
    expect(p.fault).toEqual([]);
    expect(allocCells(p)).toEqual([]);
    expect(outputs(p).contract).toBe("true");
    expect(p.tests).toContain("tests/contract/sqlite-session.test.ts");
  });

  test("a service engine: the file that reaches one of them starts only its server", () => {
    const libsql = planned(modified("src/engines/sqlite-service/hrana.ts"));
    expect(libsql.servers).toEqual(["libsql"]);
    expect(libsql.tests).toContain("tests/contract/service-libsql.test.ts");
    const turso = planned(modified("src/engines/sqlite-service/turso.ts"));
    expect(allocEngines(turso)).toEqual(["turso"]);
  });

  test("what a test builds and spawns is followed: the Worker of the D1 and Durable Objects suites", () => {
    for (const file of ["src/engines/sqlite-service/d1.ts", "src/entry/durable-objects/index.ts"]) expect(planned(modified(file)).tests).toContain("tests/contract/service-workerd.test.ts");
  });

  test("the shared core: every engine that imports it", () => {
    const p = planned(modified("src/platform/failures.ts"));
    expect(p.servers).toEqual(["postgres", "mysql", "mariadb", "libsql"]);
    expect(allocEngines(p)).toEqual(["postgres", "mysql", "mariadb", "turso"]);
    expect(jobs(p)).toContain("security");
  });

  test("a transport: only the engines that use it", () => {
    const p = planned(modified("src/transports/tcp.ts"));
    expect(p.servers).toEqual(["postgres", "mysql", "mariadb"]);
    expect(allocEngines(p)).toEqual(["postgres", "mysql", "mariadb"]);
  });

  const golden = (p: Plan): string[] => p.contractTests.filter((t) => t.startsWith("tests/contract/golden-"));

  test("golden traces (ADR 080): the driver, the recorder, the scenarios and the traces of the three series run them", () => {
    const every = ["mariadb", "mysql", "postgres"].map((e) => `tests/contract/golden-${e}.test.ts`);
    for (const file of ["src/verify/recorder/mysql.ts", "src/platform/failures.ts", "conformance/traces.ts", "tools/traces/own.ts"]) expect([file, golden(planned(modified(file)))]).toEqual([file, every]);
    const engine = planned(modified("src/engines/postgres/core.ts"));
    expect(golden(engine)).toEqual(["tests/contract/golden-postgres.test.ts"]);
    const trace = planned(modified("traces/mysql/8.4/ping.trace"));
    expect(golden(trace)).toEqual(["tests/contract/golden-mysql.test.ts"]);
    expect(trace.servers).toEqual(["mysql"]);
  });

  test("a trace of another series runs only the checks that read the files", () => {
    const p = planned(modified("traces/postgres/18/notice.trace", "traces/mariadb/10.6/ping.trace"));
    expect(p.tests).toEqual(["tools/gen-protocol/damaged.test.ts", "tools/traces/traces.test.ts"]);
    expect(p.servers).toEqual([]);
    expect(jobs(p)).toEqual([]);
  });

  test("a spec file: its readers, with its engine's server", () => {
    const p = planned(modified("spec/postgres/session-contract/contract.json"));
    expect(p.tests).toEqual(["tests/contract/session-conditions.test.ts", "tools/gen-session/session-contract.test.ts"]);
    expect(p.servers).toEqual(["postgres"]);
  });

  test("a generator: its own tests", () => {
    const p = planned(modified("tools/gen-errors/generate.ts"));
    expect(p.tests).toEqual(["tools/gen-errors/gen-errors.test.ts"]);
    expect(p.servers).toEqual([]);
    expect(jobs(p)).toEqual([]);
  });

  test("a runtime test file: the runtimes that load it", () => {
    expect(jobs(planned(modified("tests/runtime/smoke.mjs")))).toEqual(["bun", "node", "workerd"]);
    expect(jobs(planned(modified("tests/runtime/workerd.capnp")))).toEqual(["workerd"]);
    expect(jobs(planned(modified("tests/runtime/sim.capnp")))).toEqual(["workerd"]);
    expect(jobs(planned(modified("src/engines/sqlite/index.ts")))).not.toContain("node");
  });

  const pkg = JSON.parse(head.read("package.json")!) as { devDependencies: Record<string, string> };
  const withPackage = (name: string): Tree => overlay(head, { "package.json": JSON.stringify({ ...pkg, devDependencies: { ...pkg.devDependencies, [name]: "0.0.1" } }) });

  test("a dependency: what imports it, by the content of package.json", () => {
    const p = planned(modified("package.json"), { head: withPackage("@duckdb/node-api") });
    expect(p.tests).toEqual(["tests/contract/embedded.test.ts"]);
    expect(jobs(p)).toEqual(["pack", "perf"]);
    expect(planned(modified("package.json"), { head: withPackage("typescript") }).tests).toEqual([]);
    const runtime = planned(modified("package.json"), { head: withPackage("workerd") });
    expect(runtime.jobs.has("workerd")).toBe(true);
    const miniflare = planned(modified("package.json"), { head: withPackage("miniflare") });
    expect([miniflare.everything, miniflare.tests]).toEqual([false, ["tests/contract/service-workerd.test.ts"]]);
    const turso = planned(modified("package.json"), { head: withPackage("@tursodatabase/database") });
    expect(allocEngines(turso)).toEqual(["turso"]);
    expect(planned(modified("package.json"), { head: withPackage("nobody-imports-this") }).everything).toBe(true);
  });

  test("a lockfile: the dependencies the changed packages belong to", () => {
    const lock = head.read("bun.lock")!;
    const moved = lock.replace('"@duckdb/node-bindings@', '"@duckdb/node-bindings@9');
    expect(lockChange(lock, moved)).toEqual(["@duckdb/node-api"]);
    expect(lockChange(lock, lock)).toEqual([]);
    expect(lockChange(lock, lock.replace('"configVersion": 1', '"configVersion": 2'))).toBeNull();
    expect(planned(modified("bun.lock"), { head: overlay(head, { "bun.lock": moved }) }).tests).toEqual(["tests/contract/embedded.test.ts"]);
  });

  const workflow = (from: string, to: string): Plan => {
    expect(ci).toContain(from);
    return planned(modified(".github/workflows/ci.yml"), { head: overlay(head, { ".github/workflows/ci.yml": ci.replace(from, to) }) });
  };

  test("a workflow: a changed job runs that job", () => {
    const p = workflow("run: node tests/security/node-run.mjs", "run: node tests/security/node-run.mjs # x\n      - run: 'true'");
    expect(jobs(p)).toEqual(["security"]);
    expect(p.tests).toContain("tools/ci-plan/plan.test.ts");
    expect(p.servers).toEqual([]);
  });

  test("a workflow: comments alone run no job, another top level key runs everything", () => {
    const comment = workflow("name: CI\n", "# another comment\nname: CI\n");
    expect(jobs(comment)).toEqual([]);
    expect(comment.everything).toBe(false);
    expect(workflow('cron: "17 3 * * *"', 'cron: "18 3 * * *"').everything).toBe(true);
  });

  test("the pinned Bun runs everything", () => {
    expect(planned(modified(".bun-version")).everything).toBe(true);
  });

  test("an unknown path runs everything and says so", () => {
    const p = planned([{ status: "added", path: "deploy/thing.sh" }], { head: overlay(head, { "deploy/thing.sh": "true\n" }) });
    expect(p.everything).toBe(true);
    expect(p.servers).toEqual(["postgres", "mysql", "mariadb", "libsql"]);
    expect(p.rows[0]!.rule).toStartWith("NO RULE");
    expect(summary(p)).toContain("NO RULE");
  });

  test("a deleted file: what loaded it before, and the checks that name paths", () => {
    const path = "tests/contract/wire.ts";
    const p = planned([{ status: "deleted", path }], { head: overlay(head, { [path]: undefined }) });
    expect(p.tests).toContain("tests/contract/postgres.test.ts");
    expect(p.tests).toContain("tools/gen-codec/gen-codec.test.ts");
    expect(p.tests).toContain("tools/evidence/evidence.test.ts");
  });

  test("a renamed file: both names", () => {
    const [from, path] = ["src/engines/mysql-family/core.ts", "src/engines/mysql-family/wire.ts"];
    const p = planned([{ status: "renamed", path, from }], { head: overlay(head, { [path]: head.read(from), [from]: undefined }) });
    expect(p.servers).toEqual(["mysql", "mariadb"]);
    expect(p.tests).toContain("tools/gen-session/session-contract.test.ts");
    expect(p.rows[0]!.file).toBe(`${from} → ${path}`);
  });

  test("#94: its source files alone reach the fake server's test and both MySQL-family servers", () => {
    const p = planned(modified("src/engines/mysql-family/core.ts", "src/engines/mysql-family/index.ts"));
    expect(p.jobs.has("security")).toBe(true);
    expect(p.tests).toContain("tests/security/planted-secret.test.ts");
    expect(p.tests).toContain("tests/security/server-input.test.ts");
    expect(p.servers).toEqual(["mysql", "mariadb"]);
    expect(p.contractTests).toContain("tests/contract/mysql.test.ts");
  });
});

describe("modes", () => {
  test("how a run is started decides it", () => {
    expect(modeOf("pull_request", "", "").mode).toBe("pr");
    expect(modeOf("push", "", "").mode).toBe("push");
    expect(modeOf("schedule", "", "").mode).toBe("full");
    expect(modeOf("workflow_dispatch", "before 0.1", "")).toEqual({ mode: "full", why: "Full run. Reason given: before 0.1" });
    // A release calls the workflow from a tag push.
    expect(modeOf("push", "release v1", "").mode).toBe("full");
    expect(modeOf("push", "release v1", "a full run passed").mode).toBe("reused");
  });

  test("a full run is everything, a push to main is light, a reused one is nothing", () => {
    const full = planned([], { mode: "full" });
    expect(outputs(full)).toMatchObject({ tests: "all", contract_tests: "tests/contract", conformance: "postgres,mysql,mariadb,sqlite", fault: "postgres mysql mariadb", not_planned: "", canary: "true", reference: "true" });
    expect(allocCells(full)).toHaveLength(allocJobs.length);
    const push = planned(modified("src/platform/failures.ts"), { mode: "push" });
    expect(push.typecheck).toBe(true);
    expect(jobs(push)).toEqual([]);
    expect(push.servers).toEqual([]);
    expect(push.tests.every((t) => /^(tools|tests\/architecture|spec)\//.test(t))).toBe(true);
    const reused = planned(modified("src/platform/failures.ts"), { mode: "reused" });
    expect([reused.typecheck, reused.tests, jobs(reused), reused.servers]).toEqual([false, [], [], []]);
  });

  test("the summary names every changed file and what is not run, with why", () => {
    const text = summary(planned(modified("src/engines/sqlite/index.ts", "README.md")));
    for (const part of ["`src/engines/sqlite/index.ts`", "`README.md`", "### Not run", "alloc-gate: no cell:", "servers postgres, mysql, mariadb, libsql"]) expect(text).toContain(part);
  });
});

describe("the rules are complete", () => {
  test("every tracked file has a rule", () => {
    const p = planned(modified(...head.files));
    expect(p.rows.filter((r) => r.rule.includes("NO RULE")).map((r) => r.file)).toEqual([]);
  });

  test("a file a test loads that reads the disk or starts a process is in the declared list", () => {
    const cache = new Map<string, Module>();
    const loaded = new Set([...head.files].filter((f) => /\.test\.ts$/.test(f) && !f.startsWith("research/") && !f.startsWith("spec/")).flatMap((t) => [...closure(head, [t], READS, cache).files]));
    const undeclared = [...loaded].filter((f) => !f.startsWith("src/") && !(f in READS) && (cache.get(f)?.computed === true || /\b(readFileSync|readFile|readdirSync|readdir|cpSync|scanSync|spawnSync|spawn|execFileSync)\(|Bun\.(file|spawn|spawnSync|build)\b/.test(head.read(f) ?? "")));
    expect(undeclared.sort()).toEqual([]);
  });

  test("a declared glob that covers code outside src/ is loaded some other way, or only read as text", () => {
    // Each of these is compared or copied as text, and what it imports is declared beside it.
    const asText = ["src/**", "tests/architecture/fixtures/**", "tests/contract/**", "tests/contract/*.ts", "src/entry/*/capabilities.ts", "src/engines/mysql-family/**", "src/engines/postgres/**", "src/platform/**", "src/engines/**", "src/transports/**", "src/engines/*/reader.ts", "spec/*/types/**", "tools/gen-codec/runtime/**", "tools/gen-errors/generated/**", "tools/gen-protocol/generated/**", "tools/gen-protocol/fixtures/**", "tests/security/*.test.ts", "**/*.md", ".github/workflows/**"];
    const globs = [...new Set(Object.values(READS).flat())].filter((g) => g.includes("*") && !asText.includes(g));
    const code = globs.filter((g) => [...head.files].some((f) => /\.(ts|mjs)$/.test(f) && new Bun.Glob(g).match(f)));
    expect(code).toEqual([]);
  });

  test("every declared reader is a tracked file", () => {
    expect(Object.keys(READS).filter((f) => !head.files.has(f))).toEqual([]);
  });
});

describe("the final jobs", () => {
  test("green when every planned part passed, or nothing was planned", () => {
    expect(gate("success", "true", "success")).toBe("");
    expect(gate("success", "false", "skipped")).toBe("");
  });

  test("red for a failed part, a cancelled part and a failed changes", () => {
    expect(gate("success", "true", "failure")).not.toBe("");
    expect(gate("success", "true", "cancelled")).not.toBe("");
    expect(gate("success", "false", "failure")).not.toBe("");
    expect(gate("failure", "", "skipped")).not.toBe("");
    expect(gate("cancelled", "false", "skipped")).not.toBe("");
    // A planned part that did not run is not a pass.
    expect(gate("success", "true", "skipped")).not.toBe("");
    expect(gate("success", "", "skipped")).not.toBe("");
  });

  test("the script's exit code is the verdict", () => {
    const run = (PART: string) => spawnSync(process.execPath, [join(import.meta.dir, "gate.ts")], { env: { ...process.env, CHANGES: "success", PLANNED: "true", PART } }).status;
    expect([run("success"), run("failure")]).toEqual([0, 1]);
  });

  test("the cell table fails on a missing planned cell, not on an unplanned one", () => {
    const dir = mkdtempSync(join(tmpdir(), "okd-alloc-"));
    const run = (only: string[]) => spawnSync(process.execPath, [join(ROOT, "research/p2-t04/scripts/run.ts"), "--summary", dir, "--planned", JSON.stringify({ include: only.map((o) => ({ only: o })) })], { encoding: "utf8" });
    const figure = { label: "bun service turso", direct: 1, full: 2, added: 1, marginBytes: 3, pass: true, spread: { direct: [1, 1], full: [2, 2] } };
    writeFileSync(join(dir, "turso.json"), JSON.stringify({ cells: [figure] }));
    expect(run(["bun service turso"]).status).toBe(0);
    expect(run(["bun service turso"]).stdout).toContain("not planned");
    expect(run(["bun service turso", "node service turso"]).status).toBe(1);
    rmSync(dir, { recursive: true, force: true });
  });

  test("the allocation jobs cover every cell exactly once", () => {
    const run = spawnSync(process.execPath, [join(ROOT, "research/p2-t04/scripts/run.ts"), "--check-matrix", join(import.meta.dir, "alloc-jobs.json")], { encoding: "utf8" });
    expect(run.status).toBe(0);
  });
});

describe("the wiring", () => {
  type Job = { name?: string; needs?: string | string[]; if?: string; uses?: string; strategy?: { matrix?: Record<string, unknown> }; steps?: { run?: string; if?: string }[] };
  const workflow = (file: string) => (Bun.YAML.parse(head.read(`.github/workflows/${file}`)!) as { jobs: Record<string, Job> }).jobs;
  const own = workflow("ci.yml");

  test("the required names report on every run, and are red without a plan", () => {
    for (const id of ["checks", "node", "bun", "workerd", "pack"]) {
      const job = own[id]!;
      expect([id, job.needs, job.if]).toEqual([id, "changes", "${{ always() }}"]);
      expect([id, job.steps![0]!.run, job.steps![0]!.if]).toEqual([id, 'test "$CHANGES" = success', undefined]);
    }
    expect(own.node!.strategy!.matrix!.node).toEqual(["22", "24", "26"]);
    expect(own.bun!.strategy!.matrix!.bun).toEqual(["pinned", "latest"]);
  });

  test("alloc-gate and contract always report, through gate.ts", () => {
    for (const [id, part] of [["alloc-gate", "alloc-gate-cells"], ["contract", "contract-run"]] as const) {
      expect([own[id]!.needs, own[id]!.if]).toEqual([["changes", part], "${{ always() }}"]);
      expect(own[id]!.steps!.some((s) => s.run === "bun tools/ci-plan/gate.ts")).toBe(true);
    }
  });

  test("every output a job reads is one the planner writes", () => {
    const written = Object.keys(outputs(planned([])));
    const read = [...ci.matchAll(/needs\.changes\.outputs\.(\w+)/g)].map((m) => m[1]!);
    expect(read.filter((k) => !written.includes(k))).toEqual([]);
    const declared = [...ci.matchAll(/^ {6}(\w+): \$\{\{ steps\.plan\.outputs\.(\w+) \}\}$/gm)];
    expect(declared.map((m) => m[1]!).sort()).toEqual(written.sort());
    expect(declared.every((m) => m[1] === m[2])).toBe(true);
  });

  test("a release builds only behind a full run, and no job of it is skipped with the lookup", () => {
    const release = workflow("release.yml");
    expect(release.full!.uses).toBe("./.github/workflows/ci.yml");
    expect(release.full!.if).toBeUndefined();
    expect(release["full-run"]!.if).toBeUndefined();
    expect(release.build!.needs).toBe("full");
  });
});
