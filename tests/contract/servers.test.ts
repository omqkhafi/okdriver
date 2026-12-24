// A skip must not look like a pass: every suite that needs a server asks `serverVariable` for it.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { serverVariable } from "./wire.ts";

test("a missing server variable skips the suite, and fails where servers are required", () => {
  expect(serverVariable("OKDRIVER_PG", {})).toBeUndefined();
  expect(serverVariable("OKDRIVER_PG", { OKDRIVER_PG: "" })).toBeUndefined();
  expect(serverVariable("OKDRIVER_PG", { OKDRIVER_PG: "h:1/u/d", OKDRIVER_REQUIRE_SERVERS: "1" })).toBe("h:1/u/d");
  for (const env of [{ OKDRIVER_REQUIRE_SERVERS: "1" }, { OKDRIVER_PG: "", OKDRIVER_REQUIRE_SERVERS: "1" }]) {
    expect(() => serverVariable("OKDRIVER_PG", env)).toThrow("OKDRIVER_PG is not set");
  }
});

test("a partial run skips only the servers it names as not planned", () => {
  const env = { OKDRIVER_REQUIRE_SERVERS: "1", OKDRIVER_NOT_PLANNED: "OKDRIVER_PG,OKDRIVER_SQLD" };
  expect(serverVariable("OKDRIVER_PG", env)).toBeUndefined();
  expect(() => serverVariable("OKDRIVER_MYSQL", env)).toThrow("OKDRIVER_MYSQL is not set");
  // A name is matched whole.
  expect(() => serverVariable("OKDRIVER_P", env)).toThrow("OKDRIVER_P is not set");
});

test("no suite reads a server variable on its own", () => {
  const own = readdirSync(import.meta.dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && f !== "servers.test.ts")
    .filter((f) => /env(\.|\[["'])OKDRIVER_/.test(readFileSync(join(import.meta.dir, f), "utf8").replaceAll(/env\.OKDRIVER_(REQUIRE_SERVERS|NOT_PLANNED)/g, "")));
  expect(own).toEqual([]);
});
