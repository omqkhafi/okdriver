// The report document of spec/conformance-report.schema.json and the table made from it (ADR 072).
import type { Engine } from "./adapter.ts";

export type Verdict = "pass" | "differs" | "not-offered" | "error";

export interface CheckResult {
  readonly id: string;
  readonly verdict: Verdict;
  readonly policy?: string;
  readonly expected?: string;
  readonly seen?: string;
  readonly reason?: string;
}

export interface EngineRun {
  readonly driver: string;
  readonly version: string;
  readonly engine: Engine;
  readonly runtime: string;
  readonly server: string;
  readonly monitor: string;
  readonly options: readonly { readonly option: string; readonly why: string }[];
  readonly results: readonly CheckResult[];
}

export interface Report {
  readonly format: "okdriver-conformance-report/1";
  readonly contractVersion: string;
  readonly meaning: string;
  readonly runs: readonly EngineRun[];
  readonly notRun: readonly { readonly driver: string; readonly engine: Engine; readonly error: string }[];
  readonly leftOut: readonly { readonly id: string; readonly reason: string }[];
}

export const MEANING =
  "A verdict compares a driver with OKDriver's Driver Contract. `differs` means the driver does something else than the contract says, not that it has a bug. `policy` marks a behaviour that is OKDriver's own choice. `error` means the check could not finish and is never a pass.";

const escape = (text: string): string => text.replaceAll("\\", "\\\\").replaceAll("|", "\\|");

/** The Markdown of a report. Everything in it comes from the document. */
export function renderMarkdown(report: Report): string {
  const lines = ["# Conformance report", "", `Contract ${report.contractVersion}. Generated from the JSON report of the same name; do not edit.`, "", report.meaning, ""];
  lines.push("## Subjects", "", "| Subject | Driver | Version | Engine | Server | Runtime | Second client |", "| --- | --- | --- | --- | --- | --- | --- |");
  report.runs.forEach((r, i) => lines.push(`| S${i + 1} | ${escape(r.driver)} | ${r.version} | ${r.engine} | ${escape(r.server)} | ${r.runtime} | ${escape(r.monitor)} |`));
  if (report.notRun.length > 0) {
    lines.push("", "Not run:", "", ...report.notRun.map((n) => `- ${n.driver} on ${n.engine}: ${n.error}`));
  }
  const ids = [...new Set(report.runs.flatMap((r) => r.results.map((x) => x.id)))];
  lines.push("", "## Verdicts", "", "`·`: the behaviour does not apply to the engine, or the check cannot see it there.", "");
  lines.push(`| Behaviour | Policy | ${report.runs.map((_, i) => `S${i + 1}`).join(" | ")} |`, `| --- | --- | ${report.runs.map(() => "---").join(" | ")} |`);
  for (const id of ids) {
    const found = report.runs.map((r) => r.results.find((x) => x.id === id));
    lines.push(`| ${id} | ${found.some((x) => x?.policy !== undefined) ? "yes" : ""} | ${found.map((x) => x?.verdict ?? "·").join(" | ")} |`);
  }
  lines.push("", "## What was seen");
  report.runs.forEach((r, i) => {
    lines.push("", `### S${i + 1}: ${r.driver} ${r.version}, ${r.engine}`, "");
    if (r.options.length > 0) lines.push("Options the adapter sets:", "", ...r.options.map((o) => `- \`${o.option}\`: ${o.why}`), "");
    const rows = r.results.filter((x) => x.verdict !== "pass" || x.reason !== undefined);
    if (rows.length === 0) lines.push("Every check passed in full.");
    else {
      lines.push("| Behaviour | Verdict | Expected | Seen or reason |", "| --- | --- | --- | --- |");
      for (const x of rows) lines.push(`| ${x.id} | ${x.verdict} | ${escape(x.expected ?? "")} | ${escape(x.seen ?? x.reason ?? "")} |`);
    }
  });
  lines.push("", "## Contract ids not in the runner", "", "| Behaviour | Reason |", "| --- | --- |");
  for (const x of report.leftOut) lines.push(`| ${x.id} | ${escape(x.reason)} |`);
  return `${lines.join("\n")}\n`;
}
