// The runs behind sim.test.ts, as a program: `bun tests/sim/fixed.ts` prints what they found as JSON. A
// run owns its process (ADR 077): in the process of `bun test`, a loop that another file left behind would
// be put on virtual time and run into the run.
import { runSeed, type Check, type RunOptions } from "../../src/verify/sim/index.ts";
import { DIGEST_SEEDS } from "../../tools/sim/digest.ts";
import { TARGETS, TARGET_NAMES, type TargetName } from "../../tools/sim/targets.ts";
import { PLANTED } from "./plants.ts";

/**
 * Seeds of the fixed set that show a finding still open. They are not run here: sim.test.ts runs each as a
 * program of its own.
 */
const KNOWN: Partial<Record<TargetName, readonly number[]>> = { mysql: [122] };

/** The first seed, from 1, that catches each plant. */
const CAUGHT: Record<string, Record<TargetName, number>> = {
  "broken-handed-out": { postgres: 24, mysql: 86, mariadb: 86 },
  "waiter-dropped": { postgres: 19, mysql: 3, mariadb: 3 },
  "late-cancel": { postgres: 39, mysql: 24, mariadb: 23 },
  "lost-commit-as-rollback": { postgres: 265, mysql: 59, mariadb: 76 },
  "owed-answer-pooled": { postgres: 17, mysql: 59, mariadb: 76 },
};

export interface Caught {
  readonly name: string;
  readonly what: string;
  readonly target: TargetName;
  readonly seed: number;
  /** A check of the plant failed. */
  readonly caught: boolean;
  /** What the same seed reports without the plant. */
  readonly without: readonly Check[];
}

export interface Fixed {
  /** Per target, one line for each unplanted seed with a violation. */
  readonly unplanted: Record<TargetName, readonly string[]>;
  readonly planted: readonly Caught[];
  /** Traces that hold statement text or a value. */
  readonly withText: readonly string[];
  /** Targets whose seeds 1 and 2 give the same trace. */
  readonly sameForTwoSeeds: readonly string[];
  readonly globalsRestored: boolean;
}

if (import.meta.main) {
  const globals = () => [setTimeout, clearTimeout, setInterval, clearInterval, Date.now, performance.now];
  const before = globals();
  const unplanted = {} as Record<TargetName, string[]>;
  const withText: string[] = [];
  const sameForTwoSeeds: string[] = [];
  for (const name of TARGET_NAMES) {
    unplanted[name] = [];
    const hashes: string[] = [];
    for (let seed = DIGEST_SEEDS.from; seed <= DIGEST_SEEDS.to; seed++) {
      if (KNOWN[name]?.includes(seed)) continue;
      const { violations, trace, hash } = await runSeed(TARGETS[name], seed);
      if (seed <= 2) hashes.push(hash);
      if (violations.length > 0) unplanted[name].push(`seed ${seed}: ${violations.map((v) => `${v.check} ${v.detail}`).join("; ")}`);
      if (/select |insert into|values|okd_sim|pg_sleep|pg_stat/i.test(trace)) withText.push(`${name} seed ${seed}`);
    }
    if (hashes[0] === hashes[1]) sameForTwoSeeds.push(name);
  }
  const planted: Caught[] = [];
  for (const { name, what, checks, faults, plant } of PLANTED)
    for (const target of TARGET_NAMES) {
      const seed = CAUGHT[name]![target];
      const options: RunOptions = { faults };
      const found = (await runSeed(TARGETS[target], seed, { ...options, plant })).violations;
      const without = (await runSeed(TARGETS[target], seed, options)).violations.map((v) => v.check);
      planted.push({ name, what, target, seed, caught: found.some((v) => checks.includes(v.check)), without });
    }
  const globalsRestored = globals().every((value, index) => value === before[index]);
  const out: Fixed = { unplanted, planted, withText, sameForTwoSeeds, globalsRestored };
  process.stdout.write(JSON.stringify(out));
}
