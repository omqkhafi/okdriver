// Checks the feature records against the inventory: the shape from the two schemas first, then the
// rules a schema cannot express (ADR 054). A rule runs only on a document of the right shape.
import { validate, type Issue, type Json, type Reason } from "../schema/validate.ts";

export type FeatureReason =
  | Reason
  | "invalid-json"
  | "duplicate-key"
  | "duplicate-feature-id"
  | "duplicate-engine-id"
  | "cell-engine-mismatch"
  | "cell-level-mismatch"
  | "missing-record"
  | "orphan-record"
  | "record-for-na"
  | "duplicate-pair"
  | "path-mismatch"
  | "target-mismatch"
  | "missing-for-status"
  | "done-without-evidence"
  | "done-without-verified"
  | "done-without-support-level"
  | "support-level-without-verified"
  | "verified-without-evidence";

export type FeatureIssue = Issue<FeatureReason>;
export interface LoadedRecord {
  /** Repository-relative path, such as `spec/features/postgres/pipelining.json`. */
  path: string;
  value: Json;
}
export interface FeatureInput {
  recordSchema: Json;
  inventorySchema: Json;
  inventory: Json;
  records: LoadedRecord[];
}

export const INVENTORY_PATH = "spec/features/inventory.json";
export const recordPath = (engine: string, feature: string): string => `spec/features/${engine}/${feature}.json`;

type Obj = { [key: string]: Json };
interface Cell { state: "record" | "na"; level?: "full" | "partial"; detail?: string; tag?: "A" | "E" }
interface Inventory { engines: { id: string }[]; features: { id: string; cells: { [engine: string]: Cell } }[] }

/** The statuses, in the order a record advances through them (ADR 054, decision 2). */
export const STATUSES = ["planned", "specified", "in-progress", "done"] as const;

/** Fields that must be present from `specified` on. A text list must also be non-empty, except `dependencies`. */
const SPECIFIED_FIELDS = ["functional_requirements", "dependencies", "architectural_components", "compatibility", "security", "performance", "test_strategy", "acceptance", "v1_required"] as const;
const MAY_BE_EMPTY = new Set<string>(["dependencies"]);

const isObject = (v: Json | undefined): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isNonEmptyArray = (v: Json | undefined): boolean => Array.isArray(v) && v.length > 0;

function prefixed(file: string, issues: Issue[]): FeatureIssue[] {
  return issues.map((issue) => ({ ...issue, path: `${file}#${issue.path}` }));
}

export function checkFeatures(input: FeatureInput): FeatureIssue[] {
  const shape = prefixed(INVENTORY_PATH, validate(input.inventorySchema, input.inventory));
  if (shape.length > 0) return shape;
  const inventory = input.inventory as unknown as Inventory;
  const issues: FeatureIssue[] = [];
  const add = (path: string, reason: FeatureReason, message: string): void => {
    issues.push({ path, reason, message });
  };

  // The inventory's own rules.
  const engineIds = inventory.engines.map((engine) => engine.id);
  engineIds.forEach((id, i) => {
    if (engineIds.indexOf(id) !== i) add(`${INVENTORY_PATH}#/engines/${i}/id`, "duplicate-engine-id", `the engine ${JSON.stringify(id)} is listed twice`);
  });
  const cellOf = new Map<string, Cell>(); // `${feature}/${engine}` -> cell
  const featureIds = new Set<string>();
  inventory.features.forEach((feature, i) => {
    const at = `${INVENTORY_PATH}#/features/${i}`;
    if (featureIds.has(feature.id)) add(`${at}/id`, "duplicate-feature-id", `the feature id ${JSON.stringify(feature.id)} is already used`);
    featureIds.add(feature.id);
    for (const engine of engineIds) {
      if (!Object.hasOwn(feature.cells, engine)) add(`${at}/cells`, "cell-engine-mismatch", `no cell for the engine ${JSON.stringify(engine)}`);
    }
    for (const [engine, cell] of Object.entries(feature.cells)) {
      if (!engineIds.includes(engine)) add(`${at}/cells/${engine}`, "cell-engine-mismatch", `${JSON.stringify(engine)} is not in the inventory's engines`);
      const hasLevel = cell.level !== undefined;
      if (cell.state === "record" && !hasLevel) add(`${at}/cells/${engine}`, "cell-level-mismatch", "a record cell needs a level");
      if (cell.state === "na" && (hasLevel || cell.detail !== undefined)) add(`${at}/cells/${engine}`, "cell-level-mismatch", "an N/A cell has no level and no detail");
      cellOf.set(`${feature.id}/${engine}`, cell);
    }
  });

  // The records.
  const pairs = new Map<string, string>(); // `${feature}/${engine}` -> first path
  for (const record of input.records) {
    const value = record.value;
    const hasIdentity = isObject(value) && typeof value.feature === "string" && typeof value.engine === "string";
    const pair = hasIdentity ? `${value.feature as string}/${value.engine as string}` : undefined;
    const recordShape = prefixed(record.path, validate(input.recordSchema, value));
    issues.push(...recordShape);
    if (pair !== undefined) {
      const first = pairs.get(pair);
      if (first === undefined) pairs.set(pair, record.path);
      else add(`${record.path}#`, "duplicate-pair", `the pair ${pair} already has the record ${first}`);
    }
    if (recordShape.length === 0) checkRecord(record.path, value as Obj, cellOf, add);
  }

  // Every expected pair has a record.
  inventory.features.forEach((feature, i) => {
    for (const [engine, cell] of Object.entries(feature.cells)) {
      if (cell.state === "record" && !pairs.has(`${feature.id}/${engine}`)) {
        add(`${INVENTORY_PATH}#/features/${i}/cells/${engine}`, "missing-record", `no record at ${recordPath(engine, feature.id)}`);
      }
    }
  });
  return issues;
}

function checkRecord(file: string, record: Obj, cellOf: Map<string, Cell>, add: (path: string, reason: FeatureReason, message: string) => void): void {
  const feature = record.feature as string;
  const engine = record.engine as string;
  const here = (pointer: string): string => `${file}#${pointer}`;

  if (file !== recordPath(engine, feature)) add(here(""), "path-mismatch", `a record of ${feature} on ${engine} lives at ${recordPath(engine, feature)}`);

  const cell = cellOf.get(`${feature}/${engine}`);
  if (cell === undefined) add(here(""), "orphan-record", `the inventory has no cell for ${feature} on ${engine}`);
  else if (cell.state === "na") add(here(""), "record-for-na", `the inventory marks ${feature} on ${engine} as N/A: that concept does not exist, so it has no record`);
  else {
    const target = record.target as Obj;
    if (target.level !== cell.level || target.detail !== cell.detail || target.tag !== cell.tag) {
      add(here("/target"), "target-mismatch", "the target differs from the inventory cell: a scope change edits both");
    }
  }

  const status = record.status as (typeof STATUSES)[number];
  const rank = STATUSES.indexOf(status);
  if (rank >= STATUSES.indexOf("specified")) {
    for (const field of SPECIFIED_FIELDS) {
      const value = record[field];
      const missing = value === undefined || (!MAY_BE_EMPTY.has(field) && Array.isArray(value) && value.length === 0);
      if (missing) add(here(`/${field}`), "missing-for-status", `status ${status} needs ${field}${Array.isArray(value) ? " to be non-empty" : ""}`);
    }
  }
  const verified = isNonEmptyArray(record.verified);
  const evidence = isNonEmptyArray(record.evidence);
  if (status === "done") {
    if (!evidence) add(here("/evidence"), "done-without-evidence", "status done needs non-empty evidence: done always points at proof");
    if (!verified) add(here("/verified"), "done-without-verified", "status done needs non-empty verified");
    if (verified && record.support_level === undefined) add(here("/support_level"), "done-without-support-level", "status done needs a support_level, set from verified");
  }
  if (record.support_level !== undefined && !verified) add(here("/support_level"), "support-level-without-verified", "support_level is set from verified, and verified is empty");
  if (verified && !evidence) add(here("/evidence"), "verified-without-evidence", "every verified statement needs evidence");
}
