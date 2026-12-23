// The counting rule of rules.json over the code above the contract. Writes results/counts.json.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tokenize, type Token } from "../../../tests/architecture/scan.ts";

const root = new URL("..", import.meta.url).pathname;
const NAMES = /(d1|durable|hrana|sqld|libsql|turso|sqlite|cloudflare|workerd)/i;
const SQL_FIRST = /^\s*(select|insert|update|delete|begin|commit|rollback|savepoint|release|create|drop|alter|pragma|set|show|start|with)\b/i;
export const LEAK = new Set(["transport", "socket", "url", "endpoint", "header", "headers", "http", "websocket", "ws", "baton", "status", "fetch", "host", "port", "env", "binding", "ctx", "stream_id"]);
const ENGINES: Record<string, string[]> = {
  "d1-binding": ["d1.ts", "shared.ts"],
  "durable-object": ["do.ts", "shared.ts"],
  "turso-local": ["turso.ts", "shared.ts"],
  "sqld-http": ["hrana.ts", "hrana-http.ts", "shared.ts"],
  "sqld-ws": ["hrana.ts", "hrana-ws.ts", "shared.ts"],
};

export interface Hit { rule: string; file: string; line: number; text: string }

/** Rules 1 to 3 and the leak scan on one source text. */
export function scan(file: string, source: string, sqlAllowed = false): Hit[] {
  const toks = tokenize(source);
  const hits: Hit[] = [];
  const add = (rule: string, t: Token) => hits.push({ rule, file, line: t.line, text: t.value.slice(0, 80) });
  toks.forEach((t, i) => {
    const text = t.kind === "string" || t.kind === "template";
    if (text && !(t.value.startsWith(".") && t.value.endsWith(".ts")) && NAMES.test(t.value)) add("engine-name-literal", t);
    if (t.kind === "ident" && NAMES.test(t.value)) add("engine-name-identifier", t);
    if (text && !sqlAllowed && SQL_FIRST.test(t.value) && (/\s/.test(t.value.trim()) || t.value === t.value.toUpperCase())) add("sql-keyword-literal", t);
    if (t.kind === "ident" && LEAK.has(t.value)) add("transport-leak", t);
    if (t.kind === "ident" && (t.value === "id" || t.value === "class") && /^(descriptor|target|core|d)$/.test(toks[i - 2]?.value ?? "") && toks[i - 1]?.value === ".") add("branch-on-descriptor-id-or-class", t);
  });
  return hits;
}

/** Interface members of the contract, as `Interface.member`. */
export function members(source: string): { iface: string; name: string }[] {
  const out: { iface: string; name: string }[] = [];
  let iface: string | undefined;
  for (const line of source.split("\n")) {
    const open = /^export interface (\w+)/.exec(line);
    if (open) { iface = open[1]; continue; }
    if (/^}/.test(line)) iface = undefined;
    const m = iface === undefined ? null : /^ {2}(?:readonly )?(\w+)\??\s*[:(<]/.exec(line);
    if (m) out.push({ iface: iface!, name: m[1]! });
  }
  return out;
}

const codeLines = (path: string) => readFileSync(path, "utf8").split("\n").filter((l) => l.trim() !== "" && !/^\s*(\/\/|\/\*|\*)/.test(l)).length;

if (import.meta.main) {
  const above = [...readdirSync(`${root}src/platform`).map((f) => `src/platform/${f}`), "contracts/service-core.ts"];
  const hits = above.flatMap((f) => scan(f, readFileSync(root + f, "utf8"), f.endsWith("statements.ts")));
  const contract = readFileSync(`${root}contracts/service-core.ts`, "utf8");
  const failure = readFileSync(`${root}src/platform/failure.ts`, "utf8");
  const used: Record<string, Set<string>> = {};
  for (const [target, files] of Object.entries(ENGINES)) {
    const toks = [...files.map((f) => readFileSync(`${root}src/engines/${f}`, "utf8")), failure].flatMap((s) => tokenize(s));
    used[target] = new Set(toks.filter((t, i) => t.kind === "ident" && (toks[i - 1]?.value === "." || [":", "(", "?", ",", "}"].includes(toks[i + 1]?.value ?? ""))).map((t) => t.value));
  }
  const usage = members(contract).map((m) => ({ member: `${m.iface}.${m.name}`, targets: Object.keys(ENGINES).filter((t) => used[t]!.has(m.name)) }));
  const one = usage.filter((m) => m.targets.length === 1);
  const session = readFileSync(`${root}src/platform/session.ts`, "utf8");
  const conf = readFileSync(`${root}src/platform/conformance.ts`, "utf8");
  const shims: { target: string }[] = JSON.parse(readFileSync(`${root}shims.json`, "utf8")).shims;
  const result = {
    rule: "rules.json, 'counting'",
    filesAbove: above,
    branchHits: [...hits.filter((h) => h.rule !== "transport-leak"), ...one.map((m) => ({ rule: "member-used-by-one-target", file: "contracts/service-core.ts", line: 0, text: m.member }))],
    transportLeaks: hits.filter((h) => h.rule === "transport-leak"),
    reportedNotCounted: {
      capabilityTests: (`${session}\n${conf}`.match(/if \(.*capabilities\..*\)/g) ?? []),
      optionalMemberTests: (session.match(/\w+\.openTransaction === undefined/g) ?? []),
      membersNoTargetUses: usage.filter((m) => m.targets.length === 0).map((m) => m.member),
    },
    members: usage.length,
    perTarget: Object.fromEntries(
      Object.entries(ENGINES).map(([t, files]) => [t, {
        files,
        codeLinesOwn: files.filter((f) => f !== "shared.ts").reduce((n, f) => n + codeLines(`${root}src/engines/${f}`), 0),
        shims: shims.filter((s) => s.target === t).length,
        membersUsed: usage.filter((m) => m.targets.includes(t)).length,
      }]),
    ),
    codeLinesShared: codeLines(`${root}src/engines/shared.ts`),
    codeLinesAbove: above.reduce((n, f) => n + codeLines(root + f), 0),
  };
  writeFileSync(`${root}results/counts.json`, `${JSON.stringify(result, null, 1)}\n`);
  console.log(JSON.stringify(result, null, 1));
}
