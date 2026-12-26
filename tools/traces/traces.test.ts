// traces/ with no server (ADR 080), and the plants that show what the checks say.
import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PASSWORDS } from "../../conformance/trace-script.ts";
import { READS } from "../ci-plan/rules.ts";
import { disagreement } from "./check.ts";
import { faults } from "./files.ts";
import { contractServers, file, ROOT, SCENARIOS, scenariosOf, serverOf, SERVERS, DRIVER_ABSENT, type Server } from "./list.ts";

const of = (id: string): Server => SERVERS.find((s) => s.id === id)!;

/** A copy of traces/, which the test may damage. */
function copy(damage: (root: string) => void): string[] {
  const root = mkdtempSync(join(tmpdir(), "okd-traces-"));
  try {
    cpSync(`${ROOT}traces`, root, { recursive: true });
    damage(root);
    return faults(root);
  } finally {
    rmSync(root, { recursive: true });
  }
}

describe("golden traces", () => {
  test("every server target has the traces of its scenarios, each of its series, readable and without a password", () => {
    expect(faults()).toEqual([]);
  }, 60_000);

  test("our own driver is recorded on the three servers of the CI job contract, one for each engine, and the planner knows them", () => {
    const contract = contractServers();
    expect(contract.map((s) => s.engine).sort()).toEqual(["mariadb", "mysql", "postgres"]);
    for (const s of contract) expect(READS[`tests/contract/golden-${s.engine}.test.ts`]).toEqual([`traces/${s.engine}/${s.series}/**`]);
  });

  test("an absence names a series of targets.json and says why", () => {
    for (const s of SCENARIOS)
      for (const [series, reason] of Object.entries(s.absent)) {
        expect([s.name, series, SERVERS.some((t) => t.engine === s.engine && t.series === series)]).toEqual([s.name, series, true]);
        expect(reason.length).toBeGreaterThan(10);
      }
    const own = new Set(SCENARIOS.filter((s) => s.kind === "okdriver").map((s) => s.name));
    for (const engine of ["postgres", "mysql", "mariadb"] as const)
      for (const name of own) expect([engine, name, SCENARIOS.some((s) => s.engine === engine && s.name === name) !== (DRIVER_ABSENT[engine]?.[name] !== undefined)]).toEqual([engine, name, true]);
  });

  test("a series is read from a version, and 1 is not the series of 14", () => {
    expect([serverOf("postgres", "14.20 (Debian)")?.id, serverOf("mariadb", "11.4.14-MariaDB")?.id, serverOf("mysql", "26.10.0")?.id, serverOf("mysql", "8.40.1")?.id]).toEqual(["postgres-14", "mariadb-11.4", "mysql-innovation", undefined]);
  });
});

describe("what a planted defect is told as", () => {
  const scenario = (server: Server, name: string) => scenariosOf(server).find((s) => s.name === name)!;
  const golden = (server: Server, name: string): string => readFileSync(file(server, name), "utf8");

  test("a trace of one series in another's folder", () => {
    const found = copy((root) => cpSync(file(of("postgres-19"), "extended-unnamed", root), file(of("postgres-18"), "extended-unnamed", root)));
    expect(found).toEqual([expect.stringMatching(/^postgres-18 extended-unnamed: header\.server: postgres 19\.\d.* is not of series 18$/)]);
  }, 60_000);

  test("a deleted trace, and a trace of no scenario", () => {
    const found = copy((root) => {
      rmSync(file(of("mysql-9.7"), "ping", root));
      writeFileSync(file(of("mysql-9.7"), "login-native", root), golden(of("mysql-8.0"), "login-native"));
    });
    expect(found).toEqual(["mysql-9.7 login-native.trace: no scenario of that name runs on this server", "mysql-9.7 ping: the repository has no trace"]);
  }, 60_000);

  test("a password, as text or as hex", () => {
    for (const planted of [PASSWORDS.scram, Buffer.from(PASSWORDS.scram).toString("hex")]) {
      const found = copy((root) => writeFileSync(file(of("postgres-19"), "notice", root), golden(of("postgres-19"), "notice").replace('"sql":{"v":"', `"sql":{"v":"${planted}`)));
      expect(found).toEqual(["postgres-19 notice: a password of the setup is in it"]);
    }
  }, 60_000);

  test("one more round trip, and a text result where a binary one was", () => {
    const at = of("postgres-19");
    const lines = golden(at, "okdriver-query").trimEnd().split("\n");
    const sync = lines.findIndex((line) => line.includes('"m":"Parse"'));
    const pinged = [...lines.slice(0, sync), '{"c":0,"d":">","m":"Sync","len":5,"w":1}', '{"c":0,"d":"<","m":"ReadyForQuery","status":"I","len":6}', ...lines.slice(sync)].join("\n");
    expect(disagreement(at, scenario(at, "okdriver-query"), pinged)).toBe('postgres-19 okdriver-query: connection 0, client message 1 (Parse): m: the repository has "Parse", the server now gives "Sync"');
    const text = golden(at, "result-binary").replace('"resultFormats":[1]', '"resultFormats":[0]');
    expect(disagreement(at, scenario(at, "result-binary"), text)).toBe("postgres-19 result-binary: connection 0, client message 2 (Bind): resultFormats.0: the repository has 1, the server now gives 0");
  });
});
