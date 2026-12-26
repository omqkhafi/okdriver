// The golden traces of traces/postgres/ against a real server (ADR 080). Needs `cd conformance && bun install`
// and OKDRIVER_PG as in postgres.test.ts; the head of tools/traces/golden.ts says what else.
import { postgres } from "../../src/engines/postgres/index.ts";
import { goldenTests } from "../../tools/traces/golden.ts";

await goldenTests(postgres, "OKDRIVER_PG");
