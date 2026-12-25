// What a target reports, how the results become one table, and when the run fails (ADR 073).

export type Level = "supported" | "past-eol";

export interface Target {
  readonly id: string;
  readonly kind: "server" | "pooler" | "pglite";
  readonly level: Level;
  readonly engine?: "postgres" | "mysql" | "mariadb";
  readonly series?: string;
  readonly image?: string;
  readonly eol?: string | null;
  readonly eolSource?: string;
  readonly eolNote?: string;
  readonly pooler?: string;
  readonly version?: string;
  readonly mode?: "transaction" | "session";
  readonly backend?: string;
  readonly blocked?: "authentication";
  readonly source?: { readonly url: string; readonly sha256: string };
  readonly packages?: string;
}

export interface Result {
  readonly id: string;
  /** `blocked` is never a pass: the driver could not log in, and `detail` holds the server's answer. */
  readonly status: "passed" | "failed" | "blocked";
  readonly server: string;
  readonly passed: number;
  readonly failed: number;
  /** Tests and checks that did not run, counted by reason. */
  readonly skipped: Readonly<Record<string, number>>;
  /** Tests marked `test.failing` for an open finding: they failed as recorded and turn red once fixed. */
  readonly known: readonly string[];
  readonly failures: readonly string[];
  readonly detail?: string;
}

/** One `<testcase>` of the JUnit report of `bun test`. */
export interface Case {
  readonly name: string;
  readonly suite: string;
  readonly file: string;
  readonly outcome: "passed" | "failed" | "skipped";
}

const unescape = (s: string): string =>
  s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(Number(e[1] === "x" ? `0x${e.slice(2)}` : e.slice(1))) : { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e.toLowerCase()]!,
  );

export function parseJunit(xml: string): Case[] {
  const cases: Case[] = [];
  for (const match of xml.matchAll(/<testcase\b((?:[^>"]|"[^"]*")*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attribute = (name: string): string => unescape(new RegExp(`\\s${name}="([^"]*)"`).exec(match[1]!)?.[1] ?? "");
    const body = match[3] ?? "";
    cases.push({
      name: attribute("name"),
      suite: attribute("classname"),
      file: attribute("file"),
      outcome: /<(failure|error)\b/.test(body) ? "failed" : /<skipped\b/.test(body) ? "skipped" : "passed",
    });
  }
  return cases;
}

const WORDS = { postgres: /\bpostgres\b/i, mysql: /\bmysql\b/i, mariadb: /\bmariadb\b/i, sqlite: /\bsqlite\b/i, libsql: /\blibsql\b/i };

/**
 * Why a contract test did not run on a server target: it names another engine, whose server this target
 * does not start. Anything else that did not run is a failure, so that a skip cannot look like a pass.
 */
export function skipReason(engine: keyof typeof WORDS, c: Case): string | null {
  const text = `${c.suite} ${c.name}`;
  if (WORDS[engine].test(text)) return null;
  const other = Object.entries(WORDS).find(([name, word]) => name !== engine && word.test(text));
  return other === undefined ? null : `another engine's suite (${other[0]})`;
}

export interface Row {
  readonly target: Target;
  readonly result: Result | undefined;
}

export const rows = (targets: readonly Target[], results: readonly Result[]): Row[] => targets.map((target) => ({ target, result: results.find((r) => r.id === target.id) }));

/** A `supported` target or a pooler that failed or is missing fails the run; `past-eol` is only shown. */
export function failing(all: readonly Row[]): string[] {
  return all.filter((r) => (r.target.level === "supported" || r.target.kind === "pooler") && (r.result === undefined || r.result.status === "failed" || (r.result.status === "blocked" && r.target.blocked === undefined))).map((r) => r.target.id);
}

const cell = (s: string): string => s.replace(/\|/g, "\\|").replace(/\s+/g, " ");

export function table(all: readonly Row[]): string {
  const lines = ["| target | server | level | result | passed | failed | skipped, with reasons |", "| --- | --- | --- | --- | --- | --- | --- |"];
  for (const { target, result } of all) {
    if (result === undefined) {
      lines.push(`| ${target.id} | - | ${target.level} | **missing** | - | - | - |`);
      continue;
    }
    const status = result.status === "blocked" ? `blocked: ${target.blocked ?? "authentication"}` : result.status === "failed" ? "**failed**" : result.known.length > 0 ? `passed, ${result.known.length} known failure(s)` : "passed";
    const skipped = Object.entries(result.skipped).map(([why, n]) => `${n}: ${why}`).join("; ");
    lines.push(`| ${target.id} | ${cell(result.server)} | ${target.level} | ${status} | ${result.passed} | ${result.failed} | ${cell(skipped) || "0"} |`);
  }
  for (const { target, result } of all) {
    if (result === undefined) continue;
    const notes = [...result.failures.map((f) => `failed: ${f}`), ...result.known.map((f) => `known failure: ${f}`), ...(result.detail === undefined ? [] : [result.detail])];
    if (notes.length > 0) lines.push("", `**${target.id}**`, ...notes.map((n) => `- ${cell(n)}`));
  }
  return `${lines.join("\n")}\n`;
}
