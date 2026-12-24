// The fault runs by hand and at night. OKDRIVER_PG, OKDRIVER_MYSQL and OKDRIVER_MARIADB as for the
// contract tests.
//
//   bun tests/contract/fault-run.ts fixed                        the fixed set of every engine
//   bun tests/contract/fault-run.ts sweep postgres [--jobs 4]    every position, every kind
//   bun tests/contract/fault-run.ts random mysql --seed 7 --count 200
//   bun tests/contract/fault-run.ts replay mysql --seed 7        one seed, or --plan '<json>'
//
// On Node: node --experimental-transform-types --import ./tests/security/node-register.mjs, then the same.
import { writeFileSync } from "node:fs";
import type { Plan, Shape } from "../../tools/fault-proxy/plan.ts";
import { KINDS, planFromSeed, type Kind, type Offset } from "../../tools/fault-proxy/plan.ts";
import { ENGINES, fixedSet, openGround, resolve, runScript, stableCounters, type EngineName, type Report, type Violation } from "./fault-script.ts";

/** Where each kind is tried inside every message. Delay and fragment break nothing: boundaries only. */
const OFFSETS: Record<Kind, readonly Offset[]> = { delay: [0], fragment: [0], silence: [0, "middle"], close: [0, 1, "middle", "last"], reset: [0, 1, "middle", "last"] };

export function positions(shape: Shape): Plan[] {
  const plans: Plan[] = [];
  shape.forEach((counts, connection) => {
    for (const direction of ["up", "down"] as const) {
      for (let message = 0; message <= counts[direction]; message++) {
        for (const kind of KINDS) {
          for (const offset of message === counts[direction] ? [0] : OFFSETS[kind]) {
            const fault = kind === "delay" ? { kind, ms: 20 } : kind === "fragment" ? { kind, size: 1 } : { kind };
            plans.push({ connection, direction, at: { message, offset }, fault });
          }
        }
      }
    }
  });
  return plans;
}

export interface Finding {
  readonly plan: Plan;
  /** The complete messages that passed before the fault. */
  readonly delivered: readonly string[];
  readonly violations: readonly Violation[];
  readonly ends: Report["ends"];
}

/** Runs the plans on `jobs` databases side by side. */
export async function runPlans(engine: EngineName, plans: readonly Plan[], jobs: number): Promise<{ findings: Finding[]; unfired: Plan[] }> {
  const findings: Finding[] = [];
  const unfired: Plan[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: jobs }, async (_, job) => {
      const ground = await openGround(engine, job);
      for (let plan = plans[next++]; plan !== undefined; plan = plans[next++]) {
        const report = await runScript(ground, plan);
        if (report.fired === undefined) unfired.push(plan);
        if (report.violations.length > 0) findings.push({ plan, delivered: report.fired?.messages.map((m) => m.type) ?? [], violations: report.violations, ends: report.ends });
      }
      await ground.observer.close();
    }),
  );
  return { findings, unfired };
}

export async function cleanRun(engine: EngineName): Promise<Report> {
  const ground = await openGround(engine);
  await stableCounters(ground);
  const clean = await runScript(ground);
  await ground.observer.close();
  if (clean.violations.length > 0) throw new Error(`${engine}: the run without a fault fails: ${JSON.stringify(clean.violations)}`);
  return clean;
}

/**
 * The open finding that fault-proxy-known.test.ts holds: PostgreSQL has read a Parse and not its Sync,
 * says `active` for ever, and the check of a silent statement leaves the connection alone.
 */
export const isKnown = (engine: EngineName, f: Finding): boolean =>
  engine === "postgres" &&
  f.plan.direction === "up" &&
  f.plan.fault.kind === "silence" &&
  f.delivered.lastIndexOf("P") > f.delivered.lastIndexOf("S") &&
  f.violations.every((v) => v.check === "settles" || v.check === "recovers");

const replay = (engine: EngineName, plan: Plan): string =>
  `bun tests/contract/fault-run.ts replay ${engine} ${plan.seed === undefined ? `--plan '${JSON.stringify(plan)}'` : `--seed ${plan.seed}`}`;

export const describeFinding = (engine: EngineName, f: Finding): string =>
  [`${engine} ${f.plan.seed === undefined ? "" : `seed ${f.plan.seed} `}${JSON.stringify(f.plan)}`, ...f.violations.map((v) => `  ${v.check} at ${v.step}: ${v.detail}`), `  ends: ${JSON.stringify(f.ends)}`, `  replay: ${replay(engine, f.plan)}`].join("\n");

async function main(): Promise<boolean> {
  const [mode, ...rest] = process.argv.slice(2);
  const flag = (name: string): string | undefined => {
    const i = rest.indexOf(`--${name}`);
    return i < 0 ? undefined : rest[i + 1];
  };
  const named = ENGINES.find((e) => e === rest[0]);
  const engines = named === undefined ? ENGINES : [named];
  const jobs = Number(flag("jobs") ?? 1);
  const runtime = (globalThis as { Bun?: { version: string } }).Bun === undefined ? `node ${process.versions.node}` : `bun ${process.versions.bun}`;
  let failed = false;
  for (const engine of engines) {
    const started = performance.now();
    const clean = await cleanRun(engine);
    let plans: Plan[];
    if (mode === "fixed") plans = fixedSet(engine).map((n) => resolve(n, clean));
    else if (mode === "sweep") plans = positions(clean.shape);
    else if (mode === "random") plans = Array.from({ length: Number(flag("count") ?? 100) }, (_, i) => planFromSeed(Number(flag("seed")) + i, clean.shape));
    else if (mode === "replay") plans = [flag("plan") === undefined ? planFromSeed(Number(flag("seed")), clean.shape) : (JSON.parse(flag("plan")!) as Plan)];
    else throw new Error("fixed, sweep, random or replay");
    if (plans.some((p) => p.seed !== undefined && !Number.isSafeInteger(p.seed))) throw new Error("--seed is required, a whole number");

    if (mode === "replay") {
      const ground = await openGround(engine);
      await stableCounters(ground);
      const report = await runScript(ground, plans[0]);
      await ground.observer.close();
      console.log(JSON.stringify({ engine, runtime, plan: plans[0], fired: report.fired, ends: report.ends, violations: report.violations }, null, 1));
      failed ||= report.violations.length > 0;
      continue;
    }
    const { findings: all, unfired } = await runPlans(engine, plans, jobs);
    const known = all.filter((f) => isKnown(engine, f));
    const findings = all.filter((f) => !isKnown(engine, f));
    failed ||= findings.length > 0 || unfired.length > 0;
    const report = flag("report");
    if (report !== undefined) writeFileSync(`${report}.${engine}.json`, JSON.stringify({ engine, runtime, mode, plans: plans.length, findings, known, unfired }));
    console.log(`\n${engine} on ${runtime}: ${mode}${mode === "random" ? ` from seed ${flag("seed")}` : ""}, ${plans.length} plans in ${Math.round((performance.now() - started) / 1000)} s; messages ${clean.shape.map((c, i) => `connection ${i}: ${c.up} up, ${c.down} down`).join("; ")}`);
    console.log("| Fault | Positions tried | Failed | Known finding |\n| --- | --- | --- | --- |");
    const of = (list: readonly { plan: Plan }[] | readonly Plan[], kind: Kind): number => list.filter((x) => ("plan" in x ? x.plan : x).fault.kind === kind).length;
    for (const kind of KINDS) console.log(`| ${kind} | ${of(plans, kind)} | ${of(findings, kind)} | ${of(known, kind)} |`);
    if (unfired.length > 0) console.log(`not reached: ${unfired.length}, first ${JSON.stringify(unfired[0])}`);
    const checks = new Map<string, Finding[]>();
    for (const f of findings) for (const v of f.violations) checks.set(`${v.check} at ${v.step}`, [...(checks.get(`${v.check} at ${v.step}`) ?? []), f]);
    for (const [what, list] of checks) console.log(`\n${what}: ${list.length} plans; first:\n${describeFinding(engine, list[0]!)}`);
  }
  return failed;
}

if (process.argv[1]?.endsWith("fault-run.ts") === true) process.exit((await main()) ? 1 : 0);
