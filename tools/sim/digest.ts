// One line per engine and seed: the hash of the run's trace. Two runtimes, or two processes, that print the
// same lines ran every seed the same way. No Node or Bun API, so that workerd can run it too.
import { runSeed } from "../../src/verify/sim/index.ts";
import { TARGETS, TARGET_NAMES, type TargetName } from "./targets.ts";

/** The seeds compared across runtimes, per engine. */
export const DIGEST_SEEDS = { from: 1, to: 300 };

export async function digest(
  names: readonly TargetName[] = TARGET_NAMES,
  from: number = DIGEST_SEEDS.from,
  to: number = DIGEST_SEEDS.to,
): Promise<string> {
  const lines: string[] = [];
  for (const name of names)
    for (let seed = from; seed <= to; seed++) lines.push(`${name} ${seed} ${(await runSeed(TARGETS[name], seed)).hash}`);
  return `${lines.join("\n")}\n`;
}
