import type { Failure } from "../src/verify/index.ts";

/** What any thrown value shows: nothing is added, and a field the driver does not set stays absent. */
export function plainFailure(error: unknown): Failure {
  const e = (error ?? {}) as { name?: unknown; message?: unknown; cause?: unknown; code?: unknown };
  return {
    name: String(e.name),
    message: String(e.message ?? error),
    hasCause: e.cause !== undefined && e.cause !== null,
    code: typeof e.code === "string" || typeof e.code === "number" ? e.code : undefined,
  };
}

/** The version of an installed package of this folder. */
export async function installed(name: string): Promise<string> {
  const { readFileSync } = await import("node:fs");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  return (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "node_modules", name, "package.json"), "utf8")) as { version: string }).version;
}
