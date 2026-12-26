// The golden traces of traces/mariadb/ against a real server (ADR 080). Needs `cd conformance && bun install`
// and OKDRIVER_MARIADB as in postgres.test.ts; the head of tools/traces/golden.ts says what else.
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { goldenTests } from "../../tools/traces/golden.ts";

await goldenTests(mariadb, "OKDRIVER_MARIADB");
