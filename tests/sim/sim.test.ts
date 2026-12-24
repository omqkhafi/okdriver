// The deterministic simulator (ADR 077): a fixed set of seeds, one seed one trace, and a planted defect for
// each kind of failure the judge must find. Longer ranges run nightly (.github/workflows/sim.yml), and the
// comparison across runtimes runs in the Node and workerd jobs of ci.yml. Every run is in a child process:
// see fixed.ts.
import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

import { DIGEST_SEEDS } from "../../tools/sim/digest.ts";
import { TARGET_NAMES } from "../../tools/sim/targets.ts";
import type { Fixed } from "./fixed.ts";
import { PLANTED } from "./plants.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

async function bun(...args: string[]): Promise<{ readonly code: number; readonly out: string }> {
  const child = Bun.spawn(["bun", ...args], { cwd: ROOT, stdout: "pipe", stderr: "inherit" });
  const out = await new Response(child.stdout).text();
  return { code: await child.exited, out };
}
const cli = (...args: string[]) => bun("tools/sim/main.ts", ...args);

const fixed = JSON.parse((await bun("tests/sim/fixed.ts")).out) as Fixed;

describe("unplanted, the fixed seeds have no violation", () => {
  for (const name of TARGET_NAMES) test(name, () => expect(fixed.unplanted[name]).toEqual([]));
});

describe("one seed gives one trace", () => {
  test("in one process and in fresh processes", async () => {
    const range = ["all", `${DIGEST_SEEDS.from}..${DIGEST_SEEDS.to}`, "--digest", "--twice"];
    const [first, second] = await Promise.all([cli(...range), cli(...range)]);
    expect([first.code, second.code]).toEqual([0, 0]);
    expect(first.out.trim().split("\n")).toHaveLength(TARGET_NAMES.length * (DIGEST_SEEDS.to - DIGEST_SEEDS.from + 1));
    expect(second.out).toBe(first.out);
  }, 60_000);

  test("another seed gives another trace, and a trace holds no statement or value", () => {
    expect(fixed.sameForTwoSeeds).toEqual([]);
    expect(fixed.withText).toEqual([]);
  });

  test("the globals are real again after a run", () => expect(fixed.globalsRestored).toBe(true));
});

describe("a planted defect is caught, and its seed is clean without it", () => {
  test("every plant ran on every target", () => expect(fixed.planted).toHaveLength(PLANTED.length * TARGET_NAMES.length));
  for (const { name, what, target, seed, caught, without } of fixed.planted)
    test(`${name}: ${what} (${target}, seed ${seed})`, () => {
      expect(caught).toBe(true);
      expect(without).toEqual([]);
    });
});

// Open finding (ADR 077): in the MySQL family, `kill()` rejects the promise of its own answer when the
// cancel is given up while its connection is still opening, and nothing is waiting on that promise yet. The
// rejection is unhandled, which ends a Node process by default. These fail once that is fixed: then take
// the seed out of KNOWN in fixed.ts and delete these.
describe("known: a cancel given up while its connection opens leaves a rejection nobody handles", () => {
  for (const [name, seed] of [["mysql", 122], ["mariadb", 1272]] as const)
    test(`known: ${name} seed ${seed}`, async () => {
      const { code, out } = await cli(name, String(seed));
      expect(out).toContain("unhandled: 1 rejections nobody handled");
      expect(code).toBe(1);
    });
});
