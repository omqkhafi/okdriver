// The golden traces of traces/mysql/ against a real server (ADR 080). Needs `cd conformance && bun install`
// and OKDRIVER_MYSQL as in postgres.test.ts; the head of tools/traces/golden.ts says what else.
import { mysql } from "../../src/engines/mysql/index.ts";
import { goldenTests } from "../../tools/traces/golden.ts";

await goldenTests(mysql, "OKDRIVER_MYSQL");
