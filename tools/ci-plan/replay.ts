// The selection before ADR 078 and after it, over merged pull requests, from git alone: no test runs.
//
//   bun tools/ci-plan/replay.ts [--from <rev>] [--count 20]
//
// Before: every job of that commit's ci.yml that runs on a pull request, and every test file. After:
// what the planner picks for the commit against its first parent, limited to the jobs, cells and
// servers that commit's ci.yml had. "Jobs" counts the jobs that do work: a required name that only
// reports is not counted.
import { execFileSync } from "node:child_process";
import { changes, revision, type Tree } from "./graph.ts";
import { allocCells, contractPlanned, isTest, plan, ROOT, type Plan, type Server } from "./plan.ts";

interface Job {
  if?: string;
  strategy?: { matrix?: Record<string, unknown> };
  services?: Record<string, { image?: string }>;
}

type Entry = Record<string, string>;

function entries(job: Job): Entry[] {
  const matrix = job.strategy?.matrix;
  if (matrix === undefined) return [{}];
  const axes = Object.entries(matrix).filter(([key]) => key !== "include") as [string, string[]][];
  return axes.length === 0 ? (matrix.include as Entry[]) : axes.reduce<Entry[]>((all, [key, values]) => all.flatMap((e) => values.map((v) => ({ ...e, [key]: v }))), [{}]);
}

/** The server containers a job entry starts. */
function containers(job: Job, entry: Entry): string[] {
  return Object.entries(job.services ?? {}).flatMap(([name, service]) => {
    const only = /matrix\.engine == '(\w+)'/.exec(service.image ?? "")?.[1];
    return only === undefined || only === entry.engine ? [name] : [];
  });
}

const jobsOf = (tree: Tree): Record<string, Job> => (Bun.YAML.parse(tree.read(".github/workflows/ci.yml")!) as { jobs: Record<string, Job> }).jobs;

export interface Side {
  jobs: number;
  tests: number;
  servers: string[];
}

export function before(tree: Tree): Side {
  const jobs = Object.values(jobsOf(tree)).filter((job) => !job.if?.includes("schedule"));
  const all = jobs.flatMap((job) => entries(job).map((e) => ({ job, e })));
  return { jobs: all.length, tests: [...tree.files].filter(isTest).length, servers: all.flatMap(({ job, e }) => containers(job, e)) };
}

export function after(tree: Tree, p: Plan): Side {
  const jobs = jobsOf(tree);
  // `changes` itself.
  let count = 1;
  const servers: string[] = [];
  const add = (name: string, on: boolean): void => {
    if (on && jobs[name] !== undefined) count += entries(jobs[name]).filter((e) => e.bun !== "canary").length;
  };
  add("checks", p.typecheck || p.tests.length > 0);
  add("node", p.jobs.has("node"));
  add("security", p.jobs.has("security"));
  add("bun", p.jobs.has("bun"));
  add("workerd", p.jobs.has("workerd"));
  add("pack", p.jobs.has("pack"));
  add("perf-report", p.jobs.has("perf") || p.jobs.has("pack"));
  const cellJob = jobs["alloc-gate-cells"];
  if (cellJob !== undefined) {
    const run = entries(cellJob).filter((e) => allocCells(p).some((c) => c.engine === e.engine && c.runtime === e.runtime));
    count += run.length;
    for (const e of run) servers.push(...containers(cellJob, e));
  } else {
    // Before the cells had jobs of their own, one job ran them all.
    const one = jobs["alloc-gate"];
    if (one !== undefined && allocCells(p).length > 0) {
      count += 1;
      servers.push(...containers(one, {}));
    }
  }
  add("alloc-gate", cellJob !== undefined);
  if (jobs.contract !== undefined) {
    add("contract", true);
    if (contractPlanned(p)) {
      count += 1;
      const has = containers(jobs.contract, {});
      servers.push(...has.filter((name) => p.servers.includes((name === "sqld" ? "libsql" : name) as Server)));
    }
  }
  return { jobs: count, tests: p.tests.length, servers };
}

export function replay(commit: string): { title: string; before: Side; after: Side; plan: Plan } {
  const head = revision(ROOT, commit);
  const base = revision(ROOT, `${commit}^`);
  const p = plan({ mode: "pr", why: "", changes: changes(ROOT, `${commit}^`, commit), head, base });
  return { title: execFileSync("git", ["-C", ROOT, "log", "-1", "--format=%s", commit], { encoding: "utf8" }).trim(), before: before(head), after: after(head, p), plan: p };
}

const shown = (servers: readonly string[]): string => {
  if (servers.length === 0) return "0";
  const by = new Map<string, number>();
  for (const s of servers) by.set(s, (by.get(s) ?? 0) + 1);
  return `${servers.length} (${[...by].map(([name, n]) => `${name} ${n}`).join(", ")})`;
};

if (import.meta.main) {
  const option = (name: string, fallback: string): string => {
    const at = process.argv.indexOf(name);
    return at === -1 ? fallback : process.argv[at + 1]!;
  };
  const commits = execFileSync("git", ["-C", ROOT, "log", "--first-parent", "--format=%H", `-${option("--count", "20")}`, option("--from", "origin/main")], { encoding: "utf8" }).split("\n").filter((c) => c !== "");
  console.log("| PR | Jobs | Test files | Server containers before | after |\n| --- | --- | --- | --- | --- |");
  for (const commit of commits) {
    const r = replay(commit);
    const pr = /\(#(\d+)\)$/.exec(r.title)?.[1];
    const subject = r.title.replace(/ \(#\d+\)$/, "");
    const unruled = r.plan.rows.filter((row) => row.rule.includes("NO RULE")).map((row) => row.file);
    console.log(`| #${pr} ${subject.length > 60 ? `${subject.slice(0, 57)}...` : subject} | ${r.before.jobs} → ${r.after.jobs} | ${r.before.tests} → ${r.after.tests} | ${shown(r.before.servers)} | ${shown(r.after.servers)}${unruled.length > 0 ? ` NO RULE: ${unruled.join(" ")}` : ""} |`);
  }
}
