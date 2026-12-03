// Checks a Driver Contract document: the shape from spec/contract.schema.json first, then the
// rules a schema cannot express. The semantic rules run only on a document of the right shape.
import { validate, type Issue, type Json, type Reason } from "../schema/validate.ts";

export type ContractReason =
  | Reason
  | "duplicate-behaviour-id"
  | "id-area-mismatch"
  | "unknown-engine"
  | "fork-mismatch"
  | "shared-test-on-forked"
  | "version-order";

// The part of a document of the right shape that the semantic rules read. The schema is the
// source of truth for the full shape.
interface Behaviour {
  id: string;
  area: string;
  since: string;
  applies: { variance: "identical" | "forked"; engines: string[]; forks?: { engine: string }[] };
  checks: { method: string }[];
  deprecation?: { since: string };
}
interface Contract {
  contractVersion: string;
  engines: string[];
  behaviours: Behaviour[];
}

function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const difference = (left[i] as number) - (right[i] as number);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function checkContract(schema: Json, document: Json): Issue<ContractReason>[] {
  const shape = validate(schema, document);
  return shape.length > 0 ? shape : checkRules(document as unknown as Contract);
}

function checkRules(contract: Contract): Issue<ContractReason>[] {
  const issues: Issue<ContractReason>[] = [];
  const add = (path: string, reason: ContractReason, message: string): void => {
    issues.push({ path, reason, message });
  };
  const seen = new Map<string, number>();
  contract.behaviours.forEach((behaviour, index) => {
    const at = `/behaviours/${index}`;
    const first = seen.get(behaviour.id);
    if (first === undefined) seen.set(behaviour.id, index);
    else add(`${at}/id`, "duplicate-behaviour-id", `the id ${JSON.stringify(behaviour.id)} is already used by /behaviours/${first}`);

    if (!behaviour.id.startsWith(`${behaviour.area}.`)) {
      add(`${at}/id`, "id-area-mismatch", `the id must start with the area: ${JSON.stringify(`${behaviour.area}.`)}`);
    }

    const { applies } = behaviour;
    applies.engines.forEach((engine, i) => {
      if (!contract.engines.includes(engine)) add(`${at}/applies/engines/${i}`, "unknown-engine", `${JSON.stringify(engine)} is not in the document's engines`);
    });
    checkForks(behaviour, `${at}/applies`, add);

    behaviour.checks.forEach((check, i) => {
      if (check.method === "shared-test" && applies.variance !== "identical") {
        add(`${at}/checks/${i}/method`, "shared-test-on-forked", "a shared test is generated only for an identical behaviour");
      }
    });

    if (compareVersions(behaviour.since, contract.contractVersion) > 0) {
      add(`${at}/since`, "version-order", `since ${behaviour.since} is later than contractVersion ${contract.contractVersion}`);
    }
    const deprecatedIn = behaviour.deprecation?.since;
    if (deprecatedIn !== undefined && (compareVersions(deprecatedIn, behaviour.since) < 0 || compareVersions(deprecatedIn, contract.contractVersion) > 0)) {
      add(`${at}/deprecation/since`, "version-order", `deprecation since ${deprecatedIn} must lie between since ${behaviour.since} and contractVersion ${contract.contractVersion}`);
    }
  });
  return issues;
}

function checkForks(behaviour: Behaviour, at: string, add: (path: string, reason: ContractReason, message: string) => void): void {
  const { variance, engines, forks } = behaviour.applies;
  if (variance === "identical") {
    if (forks !== undefined) add(`${at}/forks`, "fork-mismatch", "an identical behaviour has no forks");
    return;
  }
  if (forks === undefined) {
    add(at, "fork-mismatch", "a forked behaviour needs forks, one per listed engine");
    return;
  }
  const covered = new Set<string>();
  forks.forEach((fork, i) => {
    if (!engines.includes(fork.engine)) add(`${at}/forks/${i}/engine`, "fork-mismatch", `${JSON.stringify(fork.engine)} is not in applies.engines`);
    else if (covered.has(fork.engine)) add(`${at}/forks/${i}/engine`, "fork-mismatch", `${JSON.stringify(fork.engine)} has more than one fork`);
    covered.add(fork.engine);
  });
  for (const engine of engines) {
    if (!covered.has(engine)) add(`${at}/forks`, "fork-mismatch", `${JSON.stringify(engine)} is listed but has no fork`);
  }
}
