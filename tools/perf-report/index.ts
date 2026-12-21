// perf-report: report-only measurements for CI (job `perf-report`) and local runs (PERF.md).
//
// Usage: bun tools/perf-report/index.ts [--baseline <measures.json>]
//
// Writes Markdown to stdout and, when set, appends it to $GITHUB_STEP_SUMMARY. Exits 0 whatever
// the numbers are. One `bun pm pack` into a temporary folder gives the tarball size; nothing is built.
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { flags, render, type Measures, type Report } from "./report.ts";

const ROOT = resolve(import.meta.dir, "../..");

async function measure(skipped: string[]): Promise<Measures | undefined> {
  const pkg = (await Bun.file(join(ROOT, "package.json")).json()) as {
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    exports?: unknown;
  };
  const runtimeDependencies = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.optionalDependencies ?? {})].sort();

  if (pkg.exports === undefined) skipped.push("Bundle module count and size per public export: no public exports yet, skipped.");
  else skipped.push("Bundle module count and size per public export: package.json declares exports, but the measurement is not written yet, skipped.");
  skipped.push("Round trips per operation and bytes per operation: no operations exist yet, skipped.");
  skipped.push("Hot-path timing: no hot path is approved in PERF.md and no suite exists, skipped.");

  const dir = mkdtempSync(join(tmpdir(), "perf-report-"));
  try {
    const tarball = join(dir, "okdriver.tgz");
    const pack = Bun.spawnSync(["bun", "pm", "pack", "--quiet", "--filename", tarball], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    if (pack.exitCode !== 0) {
      skipped.push(`Package tarball size: \`bun pm pack\` exited ${pack.exitCode}: ${pack.stderr.toString().trim()}, skipped.`);
      return undefined;
    }
    const file = Bun.file(tarball);
    return { tarballBytes: file.size, tarballFiles: countEntries(Bun.gunzipSync(await file.bytes())), runtimeDependencies };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Entries in an uncompressed tar: 512-byte headers, data padded to 512 (framing as in .github/scripts/check-pack.mjs). */
function countEntries(tar: Uint8Array): number {
  let offset = 0;
  let count = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const size = Number.parseInt(new TextDecoder().decode(header.subarray(124, 136)).replace(/\0.*$/s, "").trim(), 8);
    count += 1;
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return count;
}

const skipped: string[] = [];
const measures = await measure(skipped);

let flagged: string[] | undefined;
let baselineNote = "no baseline given (`--baseline <measures.json>`); thresholds apply once a baseline is stored.";
const at = process.argv.indexOf("--baseline");
if (at !== -1 && measures !== undefined) {
  const file = Bun.file(process.argv[at + 1] ?? "");
  if (await file.exists()) flagged = flags((await file.json()) as Measures, measures);
  else baselineNote = `baseline file ${process.argv[at + 1]} not found.`;
}

const report: Report = { measures, skipped, flagged, baselineNote };
const markdown = render(report);
process.stdout.write(markdown);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
