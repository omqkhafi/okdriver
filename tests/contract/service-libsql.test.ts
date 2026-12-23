// libSQL server over Hrana HTTP and WebSocket. Runs when OKDRIVER_SQLD is set to the server's HTTP URL
// (no authentication); without it the suite is skipped, except in the CI job `contract` (wire.ts). The image
// FS-23 used, sqld 0.24.33:
// ghcr.io/tursodatabase/libsql-server@sha256:df2fc3d8753aa096b0df0d1f2a16d6009442992f62b2bc6292d96b8a3f5f6de9
import { describe, expect, test } from "bun:test";
import { capabilities, createPool } from "../../src/entry/libsql/index.ts";
import { KEPT, KEPT_ROWS, serviceSuite } from "./service.ts";
import { serverVariable } from "./wire.ts";

const at = serverVariable("OKDRIVER_SQLD");

if (at === undefined) describe.skip("contract: libsql (set OKDRIVER_SQLD)", () => void test("real server", () => {}));
else {
  for (const [carrier, url] of [["http", at], ["ws", at.replace(/^http/, "ws")]] as const) {
    serviceSuite({ name: `libsql ${carrier}`, open: (o) => createPool({ ...o, url, tls: "disable" }), declared: capabilities, namesBatchIndex: true });

    describe(`contract: libsql ${carrier}`, () => {
      // A plain request, not through the driver.
      test("service.committed-rows-are-in-the-database: another client sees them", async () => {
        const reply = (await (
          await fetch(`${at}/v3/pipeline`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ requests: [{ type: "execute", stmt: { sql: `select a from ${KEPT} order by a` } }, { type: "close" }] }),
          })
        ).json()) as { results: { response: { result: { rows: { value: string }[][] } } }[] };
        expect(reply.results[0]!.response.result.rows.map((r) => Number(r[0]!.value))).toEqual([...KEPT_ROWS]);
      });
    });
  }
}
