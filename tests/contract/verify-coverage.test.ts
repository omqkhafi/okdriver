// Every behaviour of the Driver Contract is in the runner or left out with a reason (ADR 072), so a new
// behaviour cannot be forgotten. No server is needed.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHECKS, LEFT_OUT } from "../../src/verify/index.ts";
import { FAULTS } from "./verify-faults.ts";

interface Behaviour {
  readonly id: string;
  readonly applies: { readonly variance: string; readonly engines: readonly string[] };
}

const behaviours = JSON.parse(readFileSync(join(import.meta.dir, "../../spec/driver-contract/contract.json"), "utf8")).behaviours as Behaviour[];
const checked = CHECKS.map((c) => c.id);
const leftOut = LEFT_OUT.map((x) => x.id);

describe("the runner and the contract", () => {
  test("every contract id is checked or left out, once", () => {
    const listed = [...checked, ...leftOut];
    expect(behaviours.map((b) => b.id).filter((id) => !listed.includes(id))).toEqual([]);
    expect(listed.filter((id) => !behaviours.some((b) => b.id === id))).toEqual([]);
    expect(listed.filter((id, i) => listed.indexOf(id) !== i)).toEqual([]);
  });

  test("a checked behaviour is identical, and each of its engines is checked or has a reason", () => {
    for (const check of CHECKS) {
      const { applies } = behaviours.find((b) => b.id === check.id)!;
      expect([check.id, applies.variance]).toEqual([check.id, "identical"]);
      expect([check.id, [...check.engines, ...Object.keys(check.unseen ?? {})].sort()]).toEqual([check.id, [...applies.engines].sort()]);
    }
  });

  test("every check has a planted fault, and every fault a check", () => {
    expect(Object.keys(FAULTS).sort()).toEqual([...checked].sort());
  });
});
