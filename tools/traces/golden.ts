// The golden traces of one engine against the server that a variable names (ADR 080): the CI job
// `contract` on its three servers, and the matrix on every server target. The series is the server's own.
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { openObserver } from "../../tests/contract/fault-observer.ts";
import { server, serverVariable } from "../../tests/contract/wire.ts";
import type { WireEngine } from "../../src/platform/contracts/index.ts";
import { disagreement, record } from "./check.ts";
import { ROOT, scenariosOf, serverOf, type EngineName, type Server } from "./list.ts";

const VERSION: Record<EngineName, string> = { postgres: "select current_setting('server_version')", mysql: "select version()", mariadb: "select version()" };

/** What the setup of a server does for the reference logins (tools/matrix/servers.ts, ci.yml). */
const PREPARED: Partial<Record<EngineName, { sql: string; missing: string; logins: (name: string) => boolean }>> = {
  postgres: {
    sql: "select count(*) from pg_hba_file_rules where user_name[1] like 'okd_login_%'",
    missing: "pg_hba.conf lacks the lines of tests/contract/pg_hba.logins.conf",
    logins: (name) => name.startsWith("login-"),
  },
  mariadb: {
    // A server without the plugin has no status of that name and needs nothing.
    sql: "select count(*) from information_schema.plugins p where p.plugin_name = 'caching_sha2_password' and exists (select 1 from information_schema.global_status where variable_name = 'caching_sha2_password_rsa_public_key' and variable_value <> '')",
    missing: "caching_sha2_password has no RSA keys: load auth_mysql_sha2 and start the server again",
    logins: (name) => name.startsWith("login-caching-sha2-"),
  },
};

export async function goldenTests(engine: WireEngine, variable: string): Promise<void> {
  const name = engine.id as EngineName;
  const at = server(serverVariable(variable));
  const installed = existsSync(`${ROOT}conformance/node_modules/mysql2`);
  if (at === null || !installed) {
    if (at !== null && process.env.OKDRIVER_REQUIRE_SERVERS === "1") throw new Error(`golden traces of ${name} may not be skipped with OKDRIVER_REQUIRE_SERVERS=1: conformance/ is not installed`);
    describe.skip(`golden traces: ${name} (set ${variable}, and cd conformance && bun install)`, () => void test("real server", () => {}));
    return;
  }
  const address = { ...at.endpoint, user: at.credentials.user, database: at.credentials.database! };
  const observer = await openObserver({ engine: name, ...address });
  const version = String((await observer.run(VERSION[name]))[0]![0]);
  const target: Server | undefined = serverOf(name, version);
  const scenarios = target === undefined ? [] : scenariosOf(target);
  let unprepared: ((scenario: string) => boolean) | undefined;
  const prepared = PREPARED[name];
  if (prepared !== undefined && scenarios.some((s) => prepared.logins(s.name)) && Number((await observer.run(prepared.sql))[0]![0]) === 0) {
    if (process.env.OKDRIVER_REQUIRE_SERVERS === "1") throw new Error(`golden traces of ${name}: ${prepared.missing}`);
    unprepared = prepared.logins;
  }
  await observer.close();

  describe(`golden traces: ${target?.id ?? name}`, () => {
    test("the server is of a series that targets.json names", () => expect([version, target === undefined]).toEqual([version, false]));
    for (const scenario of scenarios) {
      const run = unprepared?.(scenario.name) ? test.skip : test;
      run(
        `golden trace: ${scenario.name}`,
        async () => expect(disagreement(target!, scenario, await record(scenario, address, engine))).toBeUndefined(),
        60_000,
      );
    }
  });
}
