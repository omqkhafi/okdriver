// Pure part of the perf report (PERF.md): flag thresholds and Markdown rendering.
// A flag is a line in the report. Nothing here fails a build.

/** The numbers `perf-report` measures today. */
export interface Measures {
  tarballBytes: number;
  tarballFiles: number;
  /** Names under `dependencies` and `optionalDependencies`. */
  runtimeDependencies: string[];
}

/** PERF.md, Flag thresholds. Growth must exceed both the absolute and the relative floor. */
export const THRESHOLDS = { bytes: { abs: 256, pct: 2 }, modules: { abs: 3, pct: 5 } } as const;

/** True when `head` grew over `base` by more than `abs` and by more than `pct` percent. Shrinking is never true. */
export function grewPast(base: number, head: number, floor: { abs: number; pct: number }): boolean {
  const delta = head - base;
  if (delta <= floor.abs) return false;
  return base === 0 || (delta / base) * 100 > floor.pct;
}

/** Flags for `head` against `base`. Shrinking numbers produce no flag. */
export function flags(base: Measures, head: Measures): string[] {
  const out: string[] = [];
  if (grewPast(base.tarballBytes, head.tarballBytes, THRESHOLDS.bytes)) {
    out.push(`tarball grew ${base.tarballBytes} to ${head.tarballBytes} B (limit: more than ${THRESHOLDS.bytes.abs} B and more than ${THRESHOLDS.bytes.pct}%)`);
  }
  for (const name of head.runtimeDependencies) {
    if (!base.runtimeDependencies.includes(name)) out.push(`new runtime dependency: ${name}`);
  }
  return out;
}

export interface Report {
  measures: Measures | undefined;
  /** One line per measurement that was not taken, with the reason. */
  skipped: string[];
  /** Absent when no baseline was given. */
  flagged: string[] | undefined;
  baselineNote: string;
}

export function render(report: Report): string {
  const lines = ["## perf-report", "", "Report-only. No number here fails a check (PERF.md).", ""];
  const m = report.measures;
  if (m !== undefined) {
    lines.push("| Measure | Value |", "| --- | --- |");
    lines.push(`| Package tarball | ${m.tarballBytes} B, ${m.tarballFiles} files |`);
    lines.push(`| Runtime dependencies | ${m.runtimeDependencies.length}${m.runtimeDependencies.length > 0 ? ` (${m.runtimeDependencies.join(", ")})` : ""} |`, "");
  }
  lines.push("### Flags", "");
  if (report.flagged === undefined) lines.push(`Not evaluated: ${report.baselineNote}`);
  else if (report.flagged.length === 0) lines.push("None.");
  else for (const f of report.flagged) lines.push(`- ${f}`);
  lines.push("", "### Skipped", "");
  for (const s of report.skipped) lines.push(`- ${s}`);
  return `${lines.join("\n")}\n`;
}
