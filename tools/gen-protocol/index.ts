// `bun run gen:protocol`: writes the generated readers.
import { readFileSync, writeFileSync } from "node:fs";
import { generate } from "./generate.ts";
import { OUTPUTS } from "./targets.ts";

const root = new URL("../../", import.meta.url).pathname;
for (const { target, file } of OUTPUTS) {
  writeFileSync(root + file, generate(readFileSync(root + target.table, "utf8"), target));
  console.log(`wrote ${file}`);
}
