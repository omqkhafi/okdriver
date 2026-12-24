// What a change reaches, and so what CI runs for it (ADR 078).
//
//   bun run plan              the change of this checkout against origin/main, uncommitted files included
//   bun run plan --run        the same, then runs the planned typechecks and tests
//   bun run plan --base <rev> [--head <rev>]
//
// ci.yml calls it with `--github`, which also writes the job outputs and the summary. The rules are the
// import graph, plus the short declared list in rules.ts.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import allocJobs from "./alloc-jobs.json" with { type: "json" };
import { changes as diff, closure, matches, revision, worktree, type Change, type Closure, type Module, type Tree } from "./graph.ts";
import { EXISTENCE_CHECKS, GATE_CODE, JOBS, QUIET, READS, type JobName, type Unit } from "./rules.ts";

export const ROOT = resolve(import.meta.dir, "../..");

export type Mode = "pr" | "push" | "full" | "reused";

export const ENGINES = ["postgres", "mysql", "mariadb", "sqlite", "d1", "durable-objects", "libsql", "turso"] as const;
export type Engine = (typeof ENGINES)[number];
/** The server a suite asks for by name, and the engine that needs it. */
export const SERVERS = { postgres: "OKDRIVER_PG", mysql: "OKDRIVER_MYSQL", mariadb: "OKDRIVER_MARIADB", libsql: "OKDRIVER_SQLD" } as const;
export type Server = keyof typeof SERVERS;
const ALL_SERVERS = Object.keys(SERVERS) as Server[];
const WIRE: readonly Engine[] = ["postgres", "mysql", "mariadb"];
const CONFORMANCE: readonly Engine[] = ["postgres", "mysql", "mariadb", "sqlite"];

export const isTest = (path: string): boolean => /(\.|_)(test|spec)\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/.test(path);

export interface Row {
  /** The changed path, with the old one for a rename. */
  readonly file: string;
  readonly rule: string;
  readonly runs: string[];
}

export interface Plan {
  readonly mode: Mode;
  readonly why: string;
  readonly rows: Row[];
  /** Every test file of the tree, for the "not run" list. */
  readonly allTests: string[];
  readonly tests: string[];
  /** The test files the contract job runs again, with servers. */
  readonly contractTests: string[];
  readonly servers: Server[];
  readonly typecheck: boolean;
  readonly jobs: Set<JobName>;
  readonly conformance: Engine[];
  readonly fault: Engine[];
  /** True when every check of a full run is planned. */
  readonly everything: boolean;
}

/** Everything a pull request can run. */
interface Selection {
  typecheck: boolean;
  everything: boolean;
  /** Test file to the servers this change needs it to reach. */
  tests: Map<string, Set<Server>>;
  jobs: Set<JobName>;
  conformance: Set<Engine>;
  fault: Set<Engine>;
}

interface Graph {
  tree: Tree;
  tests: Map<string, Closure>;
  jobs: Map<JobName, Closure>;
  entries: Map<Engine, Closure>;
}

function graphOf(tree: Tree): Graph {
  const cache = new Map<string, Module>();
  const tests = new Map([...tree.files].filter(isTest).sort().map((t) => [t, closure(tree, [t], READS, cache)]));
  const jobs = new Map(
    (Object.entries(JOBS) as [JobName, Unit][]).map(([name, unit]) => {
      const c = closure(tree, unit.roots, READS, cache, unit.shallow);
      const reads = [...c.reads, ...(unit.reads ?? []), ...(name === "pack" ? packed(tree) : [])];
      return [name, { files: c.files, reads, packages: new Set([...c.packages, ...(unit.packages ?? [])]) }];
    }),
  );
  const entries = new Map(ENGINES.map((e) => [e, closure(tree, [`src/entry/${e}/index.ts`], {}, cache)]));
  return { tree, tests, jobs, entries };
}

/** What `bun pm pack` takes, from `files` of package.json. */
function packed(tree: Tree): string[] {
  const files = (JSON.parse(tree.read("package.json") ?? "{}") as { files?: string[] }).files ?? [];
  return files.flatMap((f) => [f, `${f.replace(/\/$/, "")}/**`]);
}

const reaches = (c: Closure, path: string): boolean => c.files.has(path) || c.reads.some((glob) => matches(glob, path));

/** The engines a changed file reaches: for `src/`, the entries that load it. */
function enginesOf(graphs: readonly Graph[], path: string): readonly Engine[] {
  const spec = /^spec\/(postgres|mysql|mariadb|sqlite)\//.exec(path)?.[1] as Engine | undefined;
  if (spec !== undefined) return [spec];
  if (!path.startsWith("src/")) return ENGINES;
  const found = ENGINES.filter((e) => graphs.some((g) => g.entries.get(e)!.files.has(path)));
  return found.length > 0 ? found : ENGINES;
}

/** The server variables a test file asks for, as tools/matrix/run.ts reads them. */
function needs(tree: Tree, test: string): Server[] {
  // servers.test.ts names a variable as data and reaches no server.
  if (test === "tests/contract/servers.test.ts") return [];
  const source = tree.read(test) ?? "";
  return ALL_SERVERS.filter((s) => source.includes(`"${SERVERS[s]}"`));
}

const serversOf = (engines: readonly Engine[], wanted: readonly Server[]): Server[] => wanted.filter((s) => engines.includes(s));

function addTest(sel: Selection, test: string, servers: readonly Server[]): void {
  const set = sel.tests.get(test) ?? new Set<Server>();
  for (const s of servers) set.add(s);
  sel.tests.set(test, set);
}

function addJob(sel: Selection, job: JobName, engines: readonly Engine[]): void {
  sel.jobs.add(job);
  if (job === "conformance") for (const e of engines) if (CONFORMANCE.includes(e)) sel.conformance.add(e);
  if (job === "fault") for (const e of engines) if (WIRE.includes(e)) sel.fault.add(e);
}

function addEverything(sel: Selection, graph: Graph): void {
  sel.everything = true;
  sel.typecheck = true;
  for (const test of graph.tests.keys()) addTest(sel, test, needs(graph.tree, test));
  for (const job of graph.jobs.keys()) addJob(sel, job, ENGINES);
}

// Packages only the typecheck reads: Bun runs TypeScript without them.
const TYPES_ONLY = new Set(["typescript", "@types/bun"]);

/** The packages of a `bun.lock`, with what each depends on. */
function lockOf(text: string): { versions: Map<string, string>; uses: Map<string, string[]>; direct: string[]; rest: string } {
  const { packages = {}, workspaces, ...rest } = Bun.JSONC.parse(text) as { packages?: Record<string, unknown[]>; workspaces?: Record<string, { dependencies?: object; devDependencies?: object }> };
  const versions = new Map<string, string>();
  const uses = new Map<string, string[]>();
  for (const [name, entry] of Object.entries(packages)) {
    versions.set(name, JSON.stringify(entry));
    const about = entry.find((x) => typeof x === "object") as { dependencies?: object; optionalDependencies?: object; peerDependencies?: object } | undefined;
    uses.set(name, Object.keys({ ...about?.dependencies, ...about?.optionalDependencies, ...about?.peerDependencies }));
  }
  const root = workspaces?.[""];
  return { versions, uses, direct: Object.keys({ ...root?.dependencies, ...root?.devDependencies }), rest: JSON.stringify(rest) };
}

/** The direct dependencies a lockfile change reaches, or null when it cannot be told. */
export function lockChange(before: string, after: string): string[] | null {
  const a = lockOf(before);
  const b = lockOf(after);
  if (a.rest !== b.rest) return null;
  const changed = new Set([...a.versions.keys(), ...b.versions.keys()].filter((n) => a.versions.get(n) !== b.versions.get(n)));
  const direct = new Set([...a.direct, ...b.direct]);
  const out = new Set([...a.direct, ...b.direct].filter((n) => a.direct.includes(n) !== b.direct.includes(n)));
  for (const start of direct) {
    const seen = new Set<string>();
    const queue = [start];
    while (queue.length > 0) {
      const name = queue.pop()!;
      if (seen.has(name)) continue;
      seen.add(name);
      if (changed.has(name)) out.add(start);
      queue.push(...(a.uses.get(name) ?? []), ...(b.uses.get(name) ?? []));
    }
  }
  // A changed package that no direct dependency leads to: not explained.
  if (changed.size > 0 && out.size === 0) return null;
  return [...out].sort();
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function packagesChanged(sel: Selection, graph: Graph, names: readonly string[]): string[] {
  const runs: string[] = [];
  for (const name of names) {
    sel.typecheck = true;
    if (TYPES_ONLY.has(name)) {
      runs.push(`${name}: typecheck`);
      continue;
    }
    const tests = [...graph.tests].filter(([, c]) => c.packages.has(name)).map(([t]) => t);
    const jobs = [...graph.jobs].filter(([, c]) => c.packages.has(name)).map(([j]) => j);
    if (tests.length + jobs.length === 0) {
      addEverything(sel, graph);
      runs.push(`${name}: nothing imports it, so everything`);
      continue;
    }
    for (const t of tests) addTest(sel, t, needs(graph.tree, t));
    for (const j of jobs) addJob(sel, j, ENGINES);
    runs.push(`${name}: ${[...jobs, ...tests].join(", ")}`);
  }
  return runs;
}

/** package.json and bun.lock, by what changed in them. */
function dependencyRule(sel: Selection, graph: Graph, path: string, before: string | undefined, after: string | undefined): Omit<Row, "file"> {
  if (before === undefined || after === undefined) {
    addEverything(sel, graph);
    return { rule: `${path} added or removed`, runs: ["everything"] };
  }
  if (path === "bun.lock") {
    const names = lockChange(before, after);
    if (names === null) {
      addEverything(sel, graph);
      return { rule: "bun.lock: a change no dependency explains", runs: ["everything"] };
    }
    return { rule: `bun.lock: ${names.join(", ") || "no package changed"}`, runs: packagesChanged(sel, graph, names) };
  }
  const a = JSON.parse(before) as Record<string, unknown>;
  const b = JSON.parse(after) as Record<string, unknown>;
  const fields = Object.keys({ ...a, ...b }).filter((k) => !same(a[k], b[k]));
  const runs: string[] = [];
  // package.json is packed, whatever changed in it.
  addJob(sel, "pack", ENGINES);
  addJob(sel, "perf", ENGINES);
  runs.push("pack", "perf");
  for (const field of fields) {
    if (field === "devDependencies" || field === "dependencies") {
      const [x, y] = [a[field] ?? {}, b[field] ?? {}] as Record<string, string>[];
      runs.push(...packagesChanged(sel, graph, Object.keys({ ...x, ...y }).filter((n) => x![n] !== y![n])));
    } else if (field === "engines") {
      addJob(sel, "node", ENGINES);
      runs.push("node");
    } else if (field === "scripts") {
      sel.typecheck = true;
      runs.push("typecheck");
    } else if (!["name", "version", "description", "license", "repository", "homepage", "files", "keywords"].includes(field)) {
      addEverything(sel, graph);
      runs.push(`field ${field}: everything`);
    }
  }
  return { rule: `package.json fields: ${fields.join(", ") || "formatting"}`, runs };
}

/** ci.yml, job by job: a changed job runs that job. */
function workflowRule(sel: Selection, graph: Graph, before: string | undefined, after: string | undefined): Omit<Row, "file"> {
  type Workflow = { jobs?: Record<string, unknown> } & Record<string, unknown>;
  const all = (rule: string): Omit<Row, "file"> => {
    addEverything(sel, graph);
    return { rule, runs: ["everything"] };
  };
  if (before === undefined || after === undefined) return all("ci.yml added or removed");
  const { jobs: a = {}, ...topA } = Bun.YAML.parse(before) as Workflow;
  const { jobs: b = {}, ...topB } = Bun.YAML.parse(after) as Workflow;
  if (!same(topA, topB)) return all("ci.yml: triggers, permissions or another top level key");
  const changed = Object.keys({ ...a, ...b }).filter((job) => !same(a[job], b[job]));
  const runs: string[] = [];
  const split = "contract-run" in a || "contract-run" in b;
  for (const job of changed) {
    if (job === "checks") {
      sel.typecheck = true;
      for (const t of graph.tests.keys()) addTest(sel, t, []);
      runs.push("checks: typecheck and every test file");
    } else if (job === "node" || job === "bun" || job === "workerd" || job === "security" || job === "pack") {
      addJob(sel, job, ENGINES);
      runs.push(job);
    } else if (job === "perf-report") {
      addJob(sel, "perf", ENGINES);
      runs.push(job);
    } else if (job === "alloc-gate-cells" || job === "alloc-gate") {
      for (const j of graph.jobs.keys()) if (j.startsWith("alloc-")) addJob(sel, j, ENGINES);
      runs.push("every allocation cell");
    } else if (job === "contract-run" || (job === "contract" && !split)) {
      sel.typecheck = true;
      for (const t of graph.tests.keys()) if (t.startsWith("tests/contract/")) addTest(sel, t, needs(graph.tree, t));
      addJob(sel, "conformance", ENGINES);
      addJob(sel, "fault", ENGINES);
      runs.push("the contract on every server");
    } else if (job === "contract" || job === "conformance-reference" || job === "bun-canary" || job === "nightly-report") {
      runs.push(`${job}: not part of a pull request's parts`);
    } else {
      return all(`ci.yml: job ${job}`);
    }
  }
  return { rule: changed.length === 0 ? "ci.yml: comments or formatting only" : `ci.yml jobs: ${changed.join(", ")}`, runs };
}

/** One changed path. `graphs` are the head tree and, for a removed path, the base tree. */
function select(sel: Selection, graphs: readonly Graph[], base: Tree, path: string): Omit<Row, "file"> {
  const head = graphs[0]!;
  if (path === ".bun-version") {
    addEverything(sel, head);
    return { rule: "the pinned Bun", runs: ["everything"] };
  }
  const found: string[] = [];
  const engines = enginesOf(graphs, path);
  for (const graph of graphs) {
    for (const [test, c] of graph.tests) {
      if (!head.tests.has(test) || !reaches(c, path)) continue;
      addTest(sel, test, serversOf(engines, needs(head.tree, test)));
      found.push(test);
    }
    for (const [job, c] of graph.jobs) {
      if (!reaches(c, path)) continue;
      addJob(sel, job, engines);
      found.push(job);
    }
  }
  if (GATE_CODE.includes(path)) {
    for (const job of head.jobs.keys()) if (job.startsWith("alloc-")) addJob(sel, job, ENGINES);
    found.push("every allocation cell");
  }
  const runs = [...new Set(found)];
  if (path === ".github/workflows/ci.yml") {
    const row = workflowRule(sel, head, base.read(path), head.tree.read(path));
    return { rule: row.rule, runs: [...new Set([...row.runs, ...runs])] };
  }
  if (path === "package.json" || path === "bun.lock") {
    const row = dependencyRule(sel, head, path, base.read(path), head.tree.read(path));
    return { rule: row.rule, runs: [...new Set([...row.runs, ...runs])] };
  }
  if (/(^|\/)tsconfig[^/]*\.json$/.test(path) && !path.startsWith("conformance/")) {
    sel.typecheck = true;
    return { rule: "a TypeScript project file: typecheck", runs };
  }
  if (path.startsWith("src/")) return { rule: `source, loaded by ${engines.length === ENGINES.length ? "every engine or none" : engines.join(", ")}`, runs };
  const quiet = QUIET.find(([glob]) => matches(glob, path));
  if (runs.length > 0) return { rule: path.endsWith(".md") ? "documentation: only the checks that read documents" : "loaded or read by the checks listed", runs };
  if (quiet !== undefined) return { rule: quiet[1], runs };
  addEverything(sel, head);
  return { rule: "NO RULE for this path: everything runs. Add one in tools/ci-plan/rules.ts", runs: ["everything"] };
}

export interface Input {
  readonly mode: Mode;
  readonly why: string;
  readonly changes: readonly Change[];
  readonly head: Tree;
  readonly base: Tree;
}

export function plan({ mode, why, changes, head, base }: Input): Plan {
  const sel: Selection = { typecheck: false, everything: false, tests: new Map(), jobs: new Set(), conformance: new Set(), fault: new Set() };
  const graph = graphOf(head);
  const rows: Row[] = [];
  const removed = changes.some((c) => c.status === "deleted" || c.status === "renamed");
  const old = removed ? graphOf(base) : undefined;
  if (mode === "pr") {
    for (const change of changes) {
      const graphs = old === undefined ? [graph] : [graph, old];
      const paths = change.from === undefined ? [change.path] : [change.from, change.path];
      const row = paths.map((path) => select(sel, change.status === "deleted" || path === change.from ? graphs : [graph], base, path));
      if (change.status === "deleted" || change.status === "renamed") {
        for (const test of EXISTENCE_CHECKS) if (graph.tests.has(test)) addTest(sel, test, []);
      }
      if (!change.path.endsWith(".md")) sel.typecheck = true;
      rows.push({
        file: change.from === undefined ? `${change.path}${change.status === "modified" ? "" : ` (${change.status})`}` : `${change.from} → ${change.path}`,
        rule: [...new Set(row.map((r) => r.rule))].join("; then "),
        runs: [...new Set(row.flatMap((r) => r.runs))],
      });
    }
  } else {
    for (const change of changes) rows.push({ file: change.path, rule: mode === "push" ? "a push to main: the same light set for every file" : "not selected by file", runs: [] });
  }
  if (mode === "full") addEverything(sel, graph);
  if (mode === "push") {
    sel.typecheck = true;
    for (const test of graph.tests.keys()) if (/^(tools|tests\/architecture|spec)\//.test(test)) addTest(sel, test, []);
  }
  const servers = new Set<Server>();
  for (const set of sel.tests.values()) for (const s of set) servers.add(s);
  for (const e of [...sel.conformance, ...sel.fault]) if (e in SERVERS) servers.add(e as Server);
  const tests = [...sel.tests.keys()].sort();
  return {
    mode,
    why,
    rows,
    allTests: [...graph.tests.keys()],
    tests,
    contractTests: tests.filter((t) => t.startsWith("tests/contract/") && sel.tests.get(t)!.size > 0),
    servers: ALL_SERVERS.filter((s) => servers.has(s)),
    typecheck: sel.typecheck,
    jobs: sel.jobs,
    conformance: CONFORMANCE.filter((e) => sel.conformance.has(e)),
    fault: WIRE.filter((e) => sel.fault.has(e)),
    everything: mode === "full" || sel.everything,
  };
}

/** The allocation cells of a plan, from alloc-jobs.json. */
export const allocCells = (p: Plan): typeof allocJobs => allocJobs.filter((cell) => p.jobs.has(`alloc-${cell.engine}` as JobName));

export const contractPlanned = (p: Plan): boolean => p.contractTests.length > 0 || p.conformance.length > 0 || p.fault.length > 0;

/** The outputs of the `changes` job. */
export function outputs(p: Plan): Record<string, string> {
  const cells = allocCells(p);
  const full = p.mode === "full";
  const has = (s: Server): string => String(p.servers.includes(s));
  return {
    mode: p.mode,
    typecheck: String(p.typecheck),
    tests: full ? "all" : p.tests.map((t) => `./${t}`).join(" "),
    node: String(p.jobs.has("node")),
    bun: String(p.jobs.has("bun")),
    canary: String(full),
    security: String(p.jobs.has("security")),
    workerd: String(p.jobs.has("workerd")),
    pack: String(p.jobs.has("pack")),
    perf: String(p.jobs.has("perf") || p.jobs.has("pack")),
    alloc: String(cells.length > 0),
    alloc_matrix: JSON.stringify({ include: cells }),
    contract: String(contractPlanned(p)),
    contract_tests: full ? "tests/contract" : p.contractTests.map((t) => `./${t}`).join(" "),
    conformance: p.conformance.join(","),
    fault: p.fault.join(" "),
    postgres: has("postgres"),
    mysql: has("mysql"),
    mariadb: has("mariadb"),
    sqld: has("libsql"),
    // A suite of one of these may skip; any other missing server fails it (tests/contract/wire.ts).
    not_planned: ALL_SERVERS.filter((s) => !p.servers.includes(s)).map((s) => SERVERS[s]).join(","),
    reference: String(full),
  };
}

const code = (s: string): string => `\`${s.replaceAll("|", "\\|")}\``;

export function summary(p: Plan): string {
  const out = [`## CI plan: ${p.mode}`, "", p.why, ""];
  if (p.mode === "reused") return out.join("\n");
  out.push(`### Changed files (${p.rows.length})`, "", "| File | Rule | Runs |", "| --- | --- | --- |");
  for (const r of p.rows) out.push(`| ${code(r.file)} | ${r.rule.replaceAll("|", "\\|")} | ${r.runs.length === 0 ? "nothing of its own" : r.runs.map(code).join(" ")} |`);
  const cells = allocCells(p);
  const planned: [string, boolean, string][] = [
    ["typecheck", p.typecheck, "only documents changed"],
    ["node 22, 24, 26", p.jobs.has("node"), "nothing the smoke test or the simulator loads changed"],
    ["bun pinned, latest", p.jobs.has("bun"), "nothing the smoke test loads changed"],
    ["bun canary", p.mode === "full", "informative: nightly and full runs only"],
    ["workerd", p.jobs.has("workerd"), "nothing its smoke test or simulator loads changed"],
    ["security (node 24)", p.jobs.has("security"), "nothing tests/security loads changed"],
    ["pack", p.jobs.has("pack"), "nothing that is packed changed"],
    [`alloc-gate: ${cells.map((c) => `${c.engine}/${c.runtime}`).join(", ") || "no cell"}`, cells.length > 0, "the measured path, the gate's code and its runtime are unchanged"],
    [`contract: ${p.contractTests.length} test files`, p.contractTests.length > 0, "no planned suite reaches a server"],
    [`conformance on OKDriver: ${p.conformance.join(", ") || "none"}`, p.conformance.length > 0, "nothing it loads changed"],
    [`fault proxy fixed set on Node: ${p.fault.join(", ") || "none"}`, p.fault.length > 0, "nothing it loads changed"],
    ["conformance-reference", p.mode === "full", "nightly and full runs only"],
  ];
  out.push("", `### Runs`, "", ...planned.filter(([, on]) => on).map(([name]) => `- ${name}`));
  out.push("", `Servers: ${p.servers.join(", ") || "none"}.`, "", `Test files: ${p.tests.length} of ${p.allTests.length}.`, ...p.tests.map((t) => `- ${code(t)}`));
  out.push("", "### Not run", "", ...planned.filter(([, on]) => !on).map(([name, , why]) => `- ${name}: ${why}`));
  const notServers = ALL_SERVERS.filter((s) => !p.servers.includes(s));
  if (notServers.length > 0) out.push(`- servers ${notServers.join(", ")}: no planned check needs them; their suites skip, by name in \`OKDRIVER_NOT_PLANNED\``);
  const skipped = p.allTests.filter((t) => !p.tests.includes(t));
  if (skipped.length > 0) out.push(`- ${skipped.length} test files that no changed file reaches (the nightly run has them):`, ...skipped.map((t) => `  - ${code(t)}`));
  return `${out.join("\n")}\n`;
}

/** The mode of a CI run, from how it was started. */
export function modeOf(event: string, reason: string, reused: string): { mode: Mode; why: string } {
  if (reused !== "") return { mode: "reused", why: `Nothing runs: ${reused}` };
  if (reason !== "") return { mode: "full", why: `Full run. Reason given: ${reason}` };
  if (event === "pull_request") return { mode: "pr", why: "A pull request: what the changed files reach." };
  if (event === "push") return { mode: "push", why: "A push to main: what a merge itself can break (typecheck, repository checks)." };
  return { mode: "full", why: `Full run: ${event === "schedule" ? "the nightly schedule" : `event ${event}`}.` };
}

function main(args: string[]): number {
  const option = (name: string): string | undefined => {
    const at = args.indexOf(name);
    return at === -1 ? undefined : args[at + 1];
  };
  const github = args.includes("--github");
  const headRev = option("--head");
  const baseRev = option("--base") ?? execFileSync("git", ["-C", ROOT, "merge-base", "origin/main", headRev ?? "HEAD"], { encoding: "utf8" }).trim();
  const { mode, why } = github ? modeOf(process.env.EVENT ?? "", process.env.REASON ?? "", process.env.REUSED ?? "") : modeOf("pull_request", "", "");
  const p = plan({
    mode,
    why: github ? why : `Local plan against ${baseRev.slice(0, 7)}.`,
    changes: diff(ROOT, baseRev, headRev),
    head: headRev === undefined ? worktree(ROOT) : revision(ROOT, headRev),
    base: revision(ROOT, baseRev),
  });
  const text = summary(p);
  console.log(text);
  if (github) {
    appendFileSync(process.env.GITHUB_OUTPUT!, Object.entries(outputs(p)).map(([k, v]) => `${k}=${v}\n`).join(""));
    appendFileSync(process.env.GITHUB_STEP_SUMMARY!, text);
    return 0;
  }
  const commands = [...(p.typecheck ? ["typecheck", "typecheck:tests", "typecheck:tools"].map((s) => ["run", s]) : []), ...(p.tests.length > 0 ? [["test", ...p.tests.map((t) => `./${t}`)]] : [])];
  console.log(`Locally:\n${commands.map((c) => `  bun ${c.join(" ")}`).join("\n") || "  nothing to run"}`);
  if (p.servers.length > 0) console.log(`Suites of ${p.servers.join(", ")} need ${p.servers.map((s) => SERVERS[s]).join(", ")}; without them they skip, and CI runs them.`);
  if (!args.includes("--run")) return 0;
  let failed = 0;
  for (const c of commands) failed ||= spawnSync(process.execPath, c, { cwd: ROOT, stdio: "inherit" }).status ?? 1;
  return failed;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
