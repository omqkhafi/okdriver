// The conformance runner (ADR 072): plain TypeScript with no test framework and no driver.
import { LIFECYCLE_CHECKS } from "./checks/lifecycle.ts";
import { POOL_CHECKS } from "./checks/pool.ts";
import { RESULT_CHECKS } from "./checks/results.ts";
import type { Check } from "./harness.ts";

export * from "./adapter.ts";
export { LEFT_OUT } from "./left-out.ts";
export { run, settled, sleep, type Check } from "./harness.ts";
export * from "./report.ts";

export const CHECKS: readonly Check[] = [...RESULT_CHECKS, ...LIFECYCLE_CHECKS, ...POOL_CHECKS];
