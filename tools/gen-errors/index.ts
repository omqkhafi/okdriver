// Usage (from the repository root): bun run gen:errors
import { join } from "node:path";
import { REPO_ROOT } from "./check.ts";
import { generate } from "./generate.ts";

for (const [path, content] of Object.entries(generate())) {
  await Bun.write(join(REPO_ROOT, path), content);
  console.log(`wrote ${path}`);
}
