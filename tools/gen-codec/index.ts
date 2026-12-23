// Usage (from the repository root): bun run gen:codec
// Checks the four type files, then writes spec/<engine>/types/generated/.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { formatIssue, type Json } from "../schema/validate.ts";
import { checkTypes } from "./check.ts";
import { generate } from "./generate.ts";
import { ENGINES, type Engine, type TypeFile } from "./model.ts";

export const REPO_ROOT = join(import.meta.dir, "../..");
export const typePath = (engine: Engine): string => `spec/${engine}/types/types.json`;
export const readJson = (path: string): Json => JSON.parse(readFileSync(join(REPO_ROOT, path), "utf8")) as Json;

export function load(engine: Engine): TypeFile {
  const document = readJson(typePath(engine));
  const issues = checkTypes(readJson("spec/type-contract.schema.json"), document, REPO_ROOT);
  if (issues.length > 0) throw new Error(`${typePath(engine)}:\n${issues.map((i) => formatIssue(i)).join("\n")}`);
  return document as unknown as TypeFile;
}

export function generateAll(): { [path: string]: string } {
  return Object.assign({}, ...ENGINES.map((engine) => generate(load(engine), REPO_ROOT))) as { [path: string]: string };
}

if (import.meta.main) {
  for (const [path, content] of Object.entries(generateAll())) {
    mkdirSync(dirname(join(REPO_ROOT, path)), { recursive: true });
    writeFileSync(join(REPO_ROOT, path), content);
    console.log(`wrote ${path}`);
  }
}
