// Scores the extractor and the validator against two oracles: the toy runtime (every corpus function is executed) and
// PostgreSQL 19.0 PREPARE of what it rendered. `--check` skips PostgreSQL and uses results/oracle.json.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { recorded, type Statement } from "../api/core.ts";
import cases, { type Case } from "../corpus/manifest.ts";
import { extract, type Mode, type Query, type Seg } from "../extractor/extract.ts";
import { findings, ready, validate, type Snapshot } from "../extractor/validate.ts";
import { startPostgres } from "./pg.ts";

export const IN_SCOPE = new Set(["42601", "42P01", "42703"]);
const at = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
export interface Truth { code: string | null; params: number | null }

export async function record(): Promise<Map<Case, Statement[]>> {
  const out = new Map<Case, Statement[]>();
  for (const c of cases) {
    const module = await import(at(`corpus/${c.file}`));
    if (typeof module[c.fn] !== "function") throw new Error(`no ${c.file}#${c.fn}`);
    const statements: Statement[] = [];
    for (const input of c.inputs) {
      const before = recorded.length;
      module[c.fn](...input);
      if (recorded.length !== before + 1) throw new Error(`${c.fn} did not run one statement`);
      statements.push(recorded[before]!);
    }
    out.set(c, statements);
  }
  return out;
}

/** Whether the statement is one rendering of the shape, with each repeated part written any number of times from 1. */
export function matches(segs: readonly Seg[], statement: Statement): boolean {
  const { text, engine } = statement;
  const walk = (list: readonly Seg[], i: number, pos: number, n: number, done: (pos: number, n: number) => boolean): boolean => {
    const s = list[i];
    if (!s) return done(pos, n);
    const next = (p: number, k: number) => walk(list, i + 1, p, k, done);
    if (s.k === "text") return text.startsWith(s.s, pos) && next(pos + s.s.length, n);
    if (s.k === "param") {
      const mark = engine === "postgres" ? `$${n + 1}` : "?";
      return text.startsWith(mark, pos) && (engine !== "postgres" || !/\d/.test(text[pos + mark.length] ?? "")) && next(pos + mark.length, n + 1);
    }
    const again = (p: number, k: number): boolean =>
      walk(s.body, 0, p, k, (p2, k2) => next(p2, k2) || (p2 > p && text.startsWith(s.sep, p2) && again(p2 + s.sep.length, k2)));
    return again(pos, n);
  };
  return walk(segs, 0, 0, 0, (pos, n) => pos === text.length && n === statement.values.length);
}

export async function oracle(statements: Iterable<Statement>): Promise<Record<string, Truth>> {
  const { db, stop } = await startPostgres();
  const out: Record<string, Truth> = {};
  for (const s of statements) {
    if (s.engine !== "postgres" || out[s.text]) continue;
    try {
      await db.unsafe(`prepare fs10 as ${s.text}`);
      const [row] = (await db.unsafe("select cardinality(parameter_types) as n from pg_prepared_statements where name = 'fs10'")) as [{ n: number }];
      await db.unsafe("deallocate fs10");
      out[s.text] = { code: null, params: row.n };
    } catch (error) {
      const code = (error as { errno?: string }).errno;
      if (!code) throw error;
      out[s.text] = { code, params: null };
    }
  }
  await stop();
  return out;
}

export async function score(mode: Mode, truth: Record<string, Truth>) {
  await ready;
  const snapshot = JSON.parse(readFileSync(at("schema/snapshot.json"), "utf8")) as Snapshot;
  const ran = await record();
  const files = [...new Set(cases.map((c) => at(`corpus/${c.file}`)))];
  const { queries, diagnostics } = extract(files, at("api"), mode);
  const reports = validate(queries, snapshot);
  const key = (file: string, fn: string) => `${file}#${fn}`;
  const byFn = new Map<string, Query>();
  for (const q of queries) {
    const k = key(q.file, q.fn);
    if (byFn.has(k)) throw new Error(`two queries in ${k}`);
    byFn.set(k, q);
  }
  if (queries.length !== cases.length) throw new Error(`${queries.length} queries for ${cases.length} cases`);

  const rows = [...ran].map(([c, statements]) => {
    const q = byFn.get(key(at(`corpus/${c.file}`), c.fn))!;
    const mine = reports.filter((r) => r.fn === c.fn && r.file === q.file);
    const errors = mine.filter((r) => r.level === "error");
    const variants = q.variants ?? [];
    const unmatched = q.variants ? statements.filter((s) => !variants.some((v) => matches(v.segs, s))).map((s) => s.text) : [];
    const unobserved = variants.filter((v) => !statements.some((s) => matches(v.segs, s))).length;
    // Ground truth for each recorded statement: the PostgreSQL code, and whether every bound value got a placeholder.
    const lost = statements.filter((s) => s.engine === "postgres" && truth[s.text]!.params !== null && truth[s.text]!.params !== s.values.length);
    const pgCodes = [...new Set(statements.flatMap((s) => (s.engine === "postgres" && truth[s.text]!.code ? [truth[s.text]!.code!] : [])))];
    const bad = (s: Statement, code: string): boolean => {
      if (code === "placeholder") {
        if (s.engine === "postgres") return lost.includes(s);
        return (planted(c) && c.planted === "placeholder") as boolean; // No server oracle here: the planted label is the truth.
      }
      return s.engine === "postgres" && IN_SCOPE.has(truth[s.text]!.code ?? "");
    };
    // A validator error is false when no recorded statement that has it is wrong, or when no input produces it.
    const falseErrors = q.variants
      ? errors.filter((r) => !statements.some((s) => bad(s, r.code) && variants.some((v) => matches(v.segs, s) && findings(v.segs, q.engine, snapshot).some((f) => f.code === r.code && f.name === r.name))))
      : [];
    // What reporting notes as errors would have cost: notes on combinations no input produces.
    const falseNotes = q.variants
      ? mine.filter((r) => r.level === "note" && !statements.some((s) => bad(s, r.code) && variants.some((v) => matches(v.segs, s) && findings(v.segs, q.engine, snapshot).some((f) => f.code === r.code && f.name === r.name))))
      : [];
    const missed: string[] = [];
    if (q.variants && errors.length === 0) {
      if (pgCodes.some((x) => IN_SCOPE.has(x))) missed.push(`PostgreSQL ${pgCodes.join(", ")}`);
      if (lost.length > 0 || c.planted === "placeholder") missed.push("placeholder count");
    }
    const status = !q.variants ? "refused" : unmatched.length > 0 ? "misreport" : "reported";
    return {
      file: c.file, fn: c.fn, kind: c.kind, label: c.label, planted: c.planted ?? null, status,
      reason: q.refused ?? null, variants: variants.length, unobserved, statements: statements.length, unmatched,
      errors: errors.map((r) => `${r.code} ${r.name}`), notes: mine.filter((r) => r.level === "note").map((r) => `${r.code} ${r.name}`),
      falseErrors: falseErrors.map((r) => `${r.code} ${r.name}`), falseIfNotesWereErrors: falseNotes.length, missed,
      outOfScope: pgCodes.filter((x) => !IN_SCOPE.has(x)),
    };
  });
  function planted(c: Case) {
    return c.planted !== undefined;
  }

  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + f(r), 0);
  return {
    mode,
    totals: {
      queries: rows.length,
      statements: sum((r) => r.statements),
      misreports: sum((r) => (r.status === "misreport" ? 1 : 0)),
      falseErrors: sum((r) => r.falseErrors.length),
      missed: sum((r) => r.missed.length),
      extractRefused: sum((r) => (r.label === "extract" && r.status === "refused" ? 1 : 0)),
      refuseReported: sum((r) => (r.label === "refuse" && r.status !== "refused" ? 1 : 0)),
      unobservedVariants: sum((r) => r.unobserved),
      falseIfNotesWereErrors: sum((r) => r.falseIfNotesWereErrors),
    },
    diagnostics,
    rows,
  };
}

function table(result: Awaited<ReturnType<typeof score>>): string {
  const kinds = [...new Set(result.rows.map((r) => r.kind))];
  const lines = ["| class | label | queries | reported | refused | misreported |", "| --- | --- | ---: | ---: | ---: | ---: |"];
  for (const kind of kinds) {
    for (const label of ["extract", "refuse", "safe"]) {
      const rows = result.rows.filter((r) => r.kind === kind && r.label === label);
      const n = (s: string) => rows.filter((r) => r.status === s).length;
      if (rows.length) lines.push(`| ${kind} | ${label} | ${rows.length} | ${n("reported")} | ${n("refused")} | ${n("misreport")} |`);
    }
  }
  return lines.join("\n");
}

if (import.meta.main) {
  const check = process.argv.includes("--check");
  const ran = await record();
  const truth: Record<string, Truth> = check ? JSON.parse(readFileSync(at("results/oracle.json"), "utf8")) : await oracle([...ran.values()].flat());
  const results = [];
  for (const mode of ["marked", "unmarked-optimistic", "unmarked-strict"] as const) results.push(await score(mode, truth));
  if (!check) {
    writeFileSync(at("results/oracle.json"), JSON.stringify(truth, null, 1) + "\n");
    writeFileSync(at("results/coverage.json"), JSON.stringify(results, null, 1) + "\n");
    writeFileSync(at("results/coverage.md"), results.map((r) => `## ${r.mode}\n\n${table(r)}\n\n\`${JSON.stringify(r.totals)}\``).join("\n\n") + "\n");
  }
  for (const r of results) {
    console.log(`\n== ${r.mode} ${JSON.stringify(r.totals)}\n${table(r)}`);
    if (r.mode !== "marked") continue;
    for (const row of r.rows) {
      if (row.status !== "reported" || row.falseErrors.length || row.missed.length || row.errors.length || row.notes.length || row.outOfScope.length || row.unobserved) {
        console.log(row.fn, row.label, row.status, row.reason ?? "", JSON.stringify({ e: row.errors, n: row.notes, fe: row.falseErrors, m: row.missed, o: row.outOfScope, u: row.unobserved, un: row.unmatched.slice(0, 2) }));
      }
    }
    console.log(r.diagnostics);
  }
}
