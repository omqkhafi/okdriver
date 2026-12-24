// Runs the deterministic simulator (ADR 077, src/verify/sim).
//
//   bun tools/sim/main.ts mysql 122 --trace          replay one seed and print its trace
//   bun tools/sim/main.ts all 1..30000               every engine over a range
//   bun tools/sim/main.ts all 1..300 --digest        one hash a seed, to compare runtimes
//
// --no-faults    no fault in the network, whatever the seed would draw
// --plant <name> with a defect of tests/sim/plants.ts around the driver
// --twice        with --digest: run the range twice and fail if the two differ
// --known-open   count a seed that shows only the open finding of ADR 077 (the MySQL family's `kill()`)
//                apart, and do not fail for it. For the nightly run.
//
// Exit 1 when a seed has a violation, 2 on a wrong command line. For Node, bundle it first:
//   bun build tools/sim/main.ts --target=node --outfile .build/sim/main.mjs
import { parseArgs } from "node:util";

import { runSeed, type RunResult } from "../../src/verify/sim/index.ts";
import { PLANTED } from "../../tests/sim/plants.ts";
import { digest } from "./digest.ts";
import { TARGETS, TARGET_NAMES, type TargetName } from "./targets.ts";

const USAGE = "usage: sim <postgres|mysql|mariadb|all> <seed|from..to> [--trace] [--no-faults] [--plant name] [--known-open] [--digest [--twice]]";

function fail(why: string): never {
  console.error(`${why}\n${USAGE}`);
  process.exit(2);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    trace: { type: "boolean" },
    "no-faults": { type: "boolean" },
    plant: { type: "string" },
    digest: { type: "boolean" },
    twice: { type: "boolean" },
    "known-open": { type: "boolean" },
  },
});

const [engine = "", seeds = ""] = positionals;
const names: readonly TargetName[] = engine === "all" ? TARGET_NAMES : TARGET_NAMES.filter((name) => name === engine);
if (names.length === 0) fail(`unknown engine "${engine}"`);
const range = /^(\d+)(?:\.\.(\d+))?$/.exec(seeds);
if (range === null) fail(`not a seed or a range: "${seeds}"`);
const from = Number(range[1]);
const to = Number(range[2] ?? range[1]);
// A seed is mixed into 32 bits: a larger one would repeat a smaller one.
if (from > to || to > 0xffffffff) fail(`seeds go from 0 to ${0xffffffff}, the first no larger than the last`);
const planted = PLANTED.find((entry) => entry.name === values.plant);
if (values.plant !== undefined && planted === undefined) fail(`no plant "${values.plant}": ${PLANTED.map((entry) => entry.name).join(", ")}`);

// Only the host can see a rejection nobody handled, and listening also keeps one from ending the range.
const reasons: unknown[] = [];
process.on("unhandledRejection", (reason) => reasons.push(reason));

const run = (name: TargetName, seed: number): Promise<RunResult> =>
  runSeed(TARGETS[name], seed, {
    unhandled: () => reasons.length,
    faults: values["no-faults"] !== true && planted?.faults !== false,
    ...(planted === undefined ? {} : { plant: planted.plant }),
  });

/** The open finding and nothing else: one `kill()` of the MySQL family, given up while it was connecting. */
const onlyKnown = (name: TargetName, result: RunResult, seen: number): boolean =>
  name !== "postgres" &&
  result.violations.every((violation) => violation.check === "unhandled") &&
  reasons.slice(seen).every((reason) => (reason as Error | undefined)?.message === "aborted");

const describe = (result: RunResult): string =>
  result.violations.map((violation) => `  ${violation.check}: ${violation.detail}`).join("\n");

if (values.digest === true) {
  const first = await digest(names, from, to);
  if (values.twice === true && (await digest(names, from, to)) !== first) {
    console.error("the second run of the same seeds in one process differs from the first");
    process.exit(1);
  }
  process.stdout.write(first);
} else if (from === to) {
  let bad = false;
  for (const name of names) {
    const result = await run(name, from);
    if (values.trace === true) process.stdout.write(result.trace);
    console.log(`${name} seed ${from}: ${result.violations.length === 0 ? "ok" : "failed"}`);
    console.log(`  ${JSON.stringify(result.configuration)}`);
    console.log(`  ${result.steps} steps, ${result.simulatedMs} simulated ms, trace ${result.hash}`);
    if (result.violations.length > 0) console.log(describe(result));
    bad ||= result.violations.length > 0;
  }
  process.exit(bad ? 1 : 0);
} else {
  let bad = false;
  for (const name of names) {
    const failed: RunResult[] = [];
    let known = 0;
    let simulated = 0;
    const started = performance.now();
    for (let seed = from; seed <= to; seed++) {
      const seen = reasons.length;
      const result = await run(name, seed);
      simulated += result.simulatedMs;
      if (result.violations.length === 0) continue;
      if (values["known-open"] === true && onlyKnown(name, result, seen)) known++;
      else failed.push(result);
    }
    const real = (performance.now() - started) / 1000;
    console.log(
      `${name}: seeds ${from}..${to} (${to - from + 1}), ${failed.length} failed, ${real.toFixed(1)} s real, ` +
        `${(simulated / 1000).toFixed(0)} s simulated, ${(simulated / 1000 / real).toFixed(0)} simulated s per real s`,
    );
    if (known > 0) console.log(`  ${known} seeds showed the open finding of ADR 077`);
    if (failed.length > 0) console.log(`  failed seeds: ${failed.map((result) => result.seed).join(" ")}`);
    for (const result of failed.slice(0, 5))
      console.log(`${name} seed ${result.seed}, replay: bun tools/sim/main.ts ${name} ${result.seed} --trace\n${describe(result)}`);
    bad ||= failed.length > 0;
  }
  process.exit(bad ? 1 : 0);
}
