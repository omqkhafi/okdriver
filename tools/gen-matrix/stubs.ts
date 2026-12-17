// A `planned` stub is identity, description, target and status, and nothing else: no behaviour is
// invented. Stubs are generated once from the inventory. Afterwards a record is owned by hand, so
// `writeMissingStubs` never overwrites a file (ADR 054, decision 3).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Json } from "../schema/validate.ts";
import { recordPath } from "./check.ts";
import { recordExists } from "./load.ts";

interface Inventory {
  engines: { id: string; name: string }[];
  features: { id: string; title: string; cells: { [engine: string]: { state: string; level?: string; detail?: string; tag?: string } } }[];
}

export function stubFor(inventoryJson: Json, feature: string, engine: string): Json {
  const inventory = inventoryJson as unknown as Inventory;
  const entry = inventory.features.find((f) => f.id === feature);
  const engineName = inventory.engines.find((e) => e.id === engine)?.name;
  const cell = entry?.cells[engine];
  if (entry === undefined || engineName === undefined || cell === undefined || cell.state !== "record" || cell.level === undefined) {
    throw new Error(`the inventory has no record cell for ${feature} on ${engine}`);
  }
  const target: { [key: string]: Json } = { level: cell.level };
  if (cell.detail !== undefined) target.detail = cell.detail;
  if (cell.tag !== undefined) target.tag = cell.tag;
  return {
    format: "okdriver-feature/1",
    feature,
    engine,
    description: `Stub for "${entry.title}" on ${engineName}. It states the target only: no behaviour is specified yet.`,
    status: "planned",
    target,
    verified: [],
    evidence: [],
  };
}

/** Write a stub for every record cell that has no file. Returns the paths it wrote. */
export function writeMissingStubs(root: string, inventoryJson: Json): string[] {
  const inventory = inventoryJson as unknown as Inventory;
  const written: string[] = [];
  for (const feature of inventory.features) {
    for (const [engine, cell] of Object.entries(feature.cells)) {
      if (cell.state !== "record" || recordExists(root, engine, feature.id)) continue;
      const path = recordPath(engine, feature.id);
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), `${JSON.stringify(stubFor(inventoryJson, feature.id, engine), null, 2)}\n`);
      written.push(path);
    }
  }
  return written;
}
