// The declared capabilities of each entry, from the feature records (ADR 066). A record claims a
// value with evidence; a capability that no record claims is written at its weakest value.
import { CAPABILITY_MODEL, NO_CAPABILITIES, type CapabilityName } from "../../src/platform/contracts/index.ts";
import type { Json } from "../schema/validate.ts";

export const ENGINES = ["postgres", "mysql", "mariadb", "sqlite"] as const;
/** The SQLite-family services (ADR 071). Their claims sit in the `sqlite` records. */
export const SERVICES = ["d1", "durable-objects", "libsql", "turso"] as const;
export const outputPath = (engine: string): string => `src/entry/${engine}/capabilities.ts`;

/** The feature records that may claim each capability. */
export const CLAIMED_BY: { readonly [K in CapabilityName]: readonly string[] } = {
  cancel: ["query-cancellation"],
  cancelOutcome: ["query-cancellation"],
  interactiveTransactions: ["transactions"],
  // MySQL's pipelining cell is N/A in the inventory; its write-ahead is part of one round trip.
  pipelining: ["pipelining", "one-round-trip-execution"],
  pipeliningInTransaction: ["transactions"],
  rawCells: ["text-and-binary-execution"],
  int64: ["text-and-binary-execution"],
  binaryFormats: ["text-and-binary-execution"],
  namedStatements: ["prepared-statements"],
  multiStatement: ["multi-result-sets"],
  savepoints: ["savepoints"],
  verifiableCommit: ["transactions"],
  implicitCommitDetection: ["transactions"],
  listen: ["notifications"],
  changeStreams: ["replication-cdc"],
  tlsModes: ["tls"],
  queryResult: ["text-and-binary-execution"],
  batchResult: ["transactional-batch"],
};

export type ClaimReason = "not-a-claim" | "unknown-capability" | "wrong-record" | "bad-value" | "no-evidence" | "unknown-evidence" | "disputed-evidence" | "claimed-twice" | "unknown-service";
export interface ClaimIssue {
  readonly path: string;
  readonly reason: ClaimReason;
}

export interface Claims {
  readonly issues: ClaimIssue[];
  readonly byEngine: Map<string, Map<CapabilityName, unknown>>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function allowed(name: CapabilityName, value: unknown): boolean {
  const rule = CAPABILITY_MODEL[name];
  if (!("members" in rule)) return (rule.values as readonly unknown[]).includes(value);
  return Array.isArray(value) && new Set(value).size === value.length && value.every((m) => (rule.members as readonly unknown[]).includes(m));
}

/** `evidence` is the status of each record of the Evidence Registry, by id. */
export function readClaims(records: readonly { path: string; value: Json }[], evidence: ReadonlyMap<string, string>): Claims {
  const issues: ClaimIssue[] = [];
  const byEngine = new Map<string, Map<CapabilityName, unknown>>([...ENGINES, ...SERVICES].map((e) => [e, new Map()]));
  for (const { path, value } of records) {
    const record = value as { engine: string; feature: string; capabilities?: Record<string, unknown>; service_capabilities?: Record<string, Record<string, unknown>> };
    const claimed: [string, string, string, unknown][] = Object.entries(record.capabilities ?? {}).map(([key, claim]) => [record.engine, "capabilities", key, claim]);
    for (const [service, set] of Object.entries(record.service_capabilities ?? {})) {
      if (record.engine !== "sqlite" || !(SERVICES as readonly string[]).includes(service)) issues.push({ path: `${path}#/service_capabilities/${service}`, reason: "unknown-service" });
      else claimed.push(...Object.entries(set).map(([key, claim]): [string, string, string, unknown] => [service, `service_capabilities/${service}`, key, claim]));
    }
    for (const [target, field, key, claim] of claimed) {
      const add = (reason: ClaimReason): void => void issues.push({ path: `${path}#/${field}/${key}`, reason });
      if (!Object.hasOwn(CAPABILITY_MODEL, key)) {
        add("unknown-capability");
        continue;
      }
      const name = key as CapabilityName;
      if (!isObject(claim) || Object.keys(claim).sort().join() !== "evidence,value") {
        add("not-a-claim");
        continue;
      }
      const ids = claim.evidence;
      if (!CLAIMED_BY[name].includes(record.feature)) add("wrong-record");
      else if (!allowed(name, claim.value)) add("bad-value");
      else if (!Array.isArray(ids) || ids.length === 0) add("no-evidence");
      else if (ids.some((id) => !evidence.has(id as string))) add("unknown-evidence");
      else if (ids.some((id) => evidence.get(id as string) === "disputed")) add("disputed-evidence");
      else if (byEngine.get(target)?.has(name) !== false) add("claimed-twice");
      else byEngine.get(target)!.set(name, claim.value);
    }
  }
  return { issues, byEngine };
}

function literal(value: unknown): string {
  return Array.isArray(value) ? `Object.freeze([${value.map((v) => JSON.stringify(v)).join(", ")}] as const)` : JSON.stringify(value);
}

export function render(engine: string, claims: ReadonlyMap<CapabilityName, unknown>): string {
  const lines = (Object.keys(CAPABILITY_MODEL) as CapabilityName[]).map((name) => `  ${name}: ${literal(claims.get(name) ?? NO_CAPABILITIES[name])},`);
  return [
    `// GENERATED by \`bun run gen:capabilities\` from spec/features/${(SERVICES as readonly string[]).includes(engine) ? "sqlite" : engine}/. Do not edit: change the records.`,
    'import type { CapabilitySet } from "../../platform/index.ts";',
    "",
    "/** The most a connection of this entry can claim (ADR 066). Readable without a connection. */",
    "export const capabilities: CapabilitySet = Object.freeze({",
    ...lines,
    "});",
    "",
  ].join("\n");
}
