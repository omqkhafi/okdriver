// Every check of src/verify can fail: it passes on OKDriver's adapter and says `differs` on the same
// adapter with one planted fault. A check runs on SQLite where it applies there, so that it needs no
// server; else on PostgreSQL, else on MySQL. Variables as in postgres.test.ts.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { okdriver } from "../../conformance/adapters/okdriver.ts";
import { createHost } from "../../conformance/host.ts";
import { CHECKS, run, type Check, type CheckResult, type Engine, type Target } from "../../src/verify/index.ts";
import { FAULTS } from "./verify-faults.ts";
import { server, serverVariable } from "./wire.ts";

const directory = mkdtempSync(join(tmpdir(), "okdriver-faults-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));
const host = createHost();

const servers = { postgres: server(serverVariable("OKDRIVER_PG")), mysql: server(serverVariable("OKDRIVER_MYSQL")) };

function target(engine: Engine, name: string): Target | null {
  if (engine === "sqlite") return { engine, path: join(directory, `${name}.db`) };
  const at = servers[engine as "postgres" | "mysql"];
  return at === null ? null : { engine, ...at.endpoint, user: at.credentials.user, database: at.credentials.database! };
}

const engineOf = (check: Check): Engine => (["sqlite", "postgres", "mysql"] as const).find((e) => check.engines.includes(e))!;

async function verdict(check: Check, at: Target, fault?: (typeof FAULTS)[string][1]): Promise<CheckResult> {
  const subject = okdriver(at.engine, "under test");
  const result = await run(fault === undefined ? subject : fault(subject, at), at, host, [check]);
  return result.results[0]!;
}

describe("planted faults", () => {
  for (const check of CHECKS) {
    const [what, fault] = FAULTS[check.id]!;
    const engine = engineOf(check);
    const at = target(engine, check.id);
    test.skipIf(at === null)(
      `${check.id} on ${engine}: an adapter that ${what} differs`,
      async () => {
        const clean = await verdict(check, at!);
        expect([clean.verdict, clean.seen ?? clean.reason]).toEqual(["pass", clean.reason]);
        const faulty = await verdict(check, target(engine, `${check.id}.faulty`)!, fault);
        expect([faulty.verdict, faulty.reason]).toEqual(["differs", undefined]);
      },
      120_000,
    );
  }
});
