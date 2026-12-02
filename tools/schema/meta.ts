import { readFileSync } from "node:fs";
import type { Json } from "./validate.ts";

/** Read and parse a JSON file. Throws on a missing file or invalid JSON. */
export function readJson(path: string | URL): Json {
  return JSON.parse(readFileSync(path, "utf8")) as Json;
}

/** The schema that describes every schema `validate.ts` accepts. */
export const META_SCHEMA: Json = readJson(new URL("./meta.schema.json", import.meta.url));
