// The verdict of a final job of ci.yml (`alloc-gate`, `contract`), which reports on every run (ADR 078).
//   CHANGES=<needs.changes.result> PLANNED=<true|false> PART=<needs.<part>.result> bun tools/ci-plan/gate.ts

/** Empty when the job may pass, else why it fails. */
export function gate(changes: string, planned: string, part: string): string {
  if (changes !== "success") return `the plan was not made: changes is ${changes || "missing"}`;
  if (planned === "true") return part === "success" ? "" : `a planned part is ${part || "missing"}`;
  if (planned === "false") return part === "skipped" || part === "success" ? "" : `an unplanned part is ${part || "missing"}`;
  return `the plan does not say whether this was planned: "${planned}"`;
}

if (import.meta.main) {
  const { CHANGES = "", PLANNED = "", PART = "" } = process.env;
  const wrong = gate(CHANGES, PLANNED, PART);
  console.log(wrong === "" ? (PLANNED === "true" ? "every planned part passed" : "nothing was planned") : wrong);
  process.exit(wrong === "" ? 0 : 1);
}
