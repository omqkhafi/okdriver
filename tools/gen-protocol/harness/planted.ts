// The core of src/ on a reader generated with a fault in it. Test code.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generate, type Plant } from "../generate.ts";
import { MYSQL_BACKEND, POSTGRES_BACKEND } from "../targets.ts";

const root = new URL("../../../", import.meta.url).pathname;

/** The module of the core, loaded from a copy beside the faulty reader. */
export async function plantedCore<Core>(family: "postgres" | "mysql-family", plant: Plant): Promise<Core> {
  const dir = mkdtempSync(join(tmpdir(), "okd-proto-"));
  try {
    const file = join(dir, `${plant}.ts`);
    const copy = join(dir, "core.ts");
    const target = family === "postgres" ? POSTGRES_BACKEND : MYSQL_BACKEND;
    writeFileSync(file, generate(readFileSync(root + target.table, "utf8"), { ...target, contracts: `${root}src/platform/contracts/index.ts` }, plant));
    writeFileSync(copy, readFileSync(`${root}src/engines/${family}/core.ts`, "utf8").replaceAll("../../platform/", `${root}src/platform/`).replace("./reader.ts", file));
    return (await import(copy)) as Core;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
