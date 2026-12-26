// What the golden traces are (ADR 080): the scenarios, the series that lack one and why, and where each
// trace is kept. The servers are those of tools/matrix/targets.json, never a second list.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type EngineName = "postgres" | "mysql" | "mariadb";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));

export interface Server {
  readonly id: string;
  readonly engine: EngineName;
  readonly series: string;
  readonly image: string;
  readonly level: string;
}

export const SERVERS: readonly Server[] = (JSON.parse(readFileSync(`${ROOT}tools/matrix/targets.json`, "utf8")) as { targets: (Server & { kind: string })[] }).targets.filter((t) => t.kind === "server");

/** The servers of the CI job `contract`, where our own driver is recorded: by their images in ci.yml. */
export function contractServers(workflow = readFileSync(`${ROOT}.github/workflows/ci.yml`, "utf8")): readonly Server[] {
  const job = workflow.slice(workflow.indexOf("\n  contract-run:"), workflow.indexOf("\n  contract:"));
  return SERVERS.filter((s) => job.includes(s.image.slice(s.image.indexOf("@"))));
}

/** The server of that engine whose series a version string is of. */
export function serverOf(engine: EngineName, version: string): Server | undefined {
  // MariaDB before 11 names itself `5.5.5-10.x` in the greeting, which a trace's header holds.
  if (engine === "mariadb") version = version.replace(/^5\.5\.5-/, "");
  return SERVERS.find((s) => s.engine === engine && version.startsWith(s.series) && !/^\d/.test(version.slice(s.series.length)));
}

export type Kind = "reference" | "okdriver";

export interface Scenario {
  /** Also the file's name. */
  readonly name: string;
  readonly engine: EngineName;
  readonly kind: Kind;
  /** By series, why a server of that series has no such trace. */
  readonly absent: Readonly<Record<string, string>>;
  /** True where the server refuses the login before it has said its version: the header is `unknown`. */
  readonly versionless: boolean;
}

const of = (kind: Kind, engine: EngineName, names: readonly string[], absent: Readonly<Record<string, Readonly<Record<string, string>>>> = {}): Scenario[] =>
  names.map((name) => ({ name, engine, kind, absent: absent[name] ?? {}, versionless: engine === "postgres" && name === "error-startup" }));

const each = (series: readonly string[], reason: string): Record<string, string> => Object.fromEntries(series.map((s) => [s, reason]));

const FAMILY = ["query-text", "query-several-results", "call-procedure", "statement-prepare-execute-close", "error-prepare", "error-execute", "transaction-flags", "session-tracking", "local-infile-accepted", "local-infile-refused", "change-user", "reset-connection", "ping"];

export const SCENARIOS: readonly Scenario[] = [
  ...of("reference", "postgres", [
    "login-scram",
    "login-md5",
    "login-cleartext",
    "query-multi-statement",
    "extended-unnamed",
    "extended-named-twice",
    "result-text",
    "result-binary",
    "error-startup",
    "error-simple",
    "error-parse",
    "error-bind",
    "error-execute",
    "error-commit",
    "error-in-pipeline",
    "notice",
    "transaction-commit",
    "transaction-rollback",
    "transaction-savepoint",
    "transaction-failed",
    "cursor-in-parts",
    "copy-in",
    "copy-out",
    "copy-fail",
    "listen-notify",
    "cancel",
  ]),
  ...of("reference", "mysql", ["login-caching-sha2-full", "login-caching-sha2-fast", "login-native", "login-sha256", ...FAMILY], {
    "login-native": {
      "8.4": "the server does not load mysql_native_password unless it is started with it",
      ...each(["9.7", "26.10"], "MySQL removed mysql_native_password"),
    },
  }),
  ...of("reference", "mariadb", ["login-native", "login-ed25519", "login-parsec", "login-caching-sha2-full", "login-caching-sha2-fast", "statement-execute-behind-prepare", "bulk-execute", ...FAMILY], {
    "login-parsec": each(["10.6", "10.11", "11.4"], "the server has no parsec plugin"),
    "login-caching-sha2-full": each(["10.6", "10.11"], "the server has no caching_sha2_password plugin"),
    "login-caching-sha2-fast": each(["10.6", "10.11"], "the server has no caching_sha2_password plugin"),
  }),
  ...of("okdriver", "postgres", ["okdriver-login", "okdriver-query", "okdriver-query-parameters", "okdriver-error", "okdriver-transaction", "okdriver-rollback", "okdriver-checkout-release", "okdriver-cancel"]),
  ...of("okdriver", "mysql", ["okdriver-login", "okdriver-query", "okdriver-error", "okdriver-transaction", "okdriver-rollback", "okdriver-checkout-release", "okdriver-cancel"]),
  ...of("okdriver", "mariadb", ["okdriver-login", "okdriver-query", "okdriver-error", "okdriver-transaction", "okdriver-rollback", "okdriver-checkout-release", "okdriver-cancel"]),
];

/** A query with parameters is absent where the driver has none: MySQL and MariaDB (ADR 035). */
export const DRIVER_ABSENT: Readonly<Partial<Record<EngineName, Readonly<Record<string, string>>>>> = {
  mysql: { "okdriver-query-parameters": "the driver sends no MySQL-family parameters yet (ADR 035)" },
  mariadb: { "okdriver-query-parameters": "the driver sends no MySQL-family parameters yet (ADR 035)" },
};

/** The scenarios that a server has a trace of. */
export function scenariosOf(server: Server, contract: readonly Server[] = contractServers()): readonly Scenario[] {
  return SCENARIOS.filter((s) => s.engine === server.engine && s.absent[server.series] === undefined && (s.kind === "reference" || contract.some((c) => c.id === server.id)));
}

export const directory = (server: Server, root = `${ROOT}traces`): string => `${root}/${server.engine}/${server.series}`;
export const file = (server: Server, scenario: string, root?: string): string => `${directory(server, root)}/${scenario}.trace`;
