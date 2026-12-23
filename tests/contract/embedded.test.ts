import { createPool } from "../../src/entry/sqlite/index.ts";
import { createEmbeddedPool } from "../../src/platform/index.ts";
import { conformance } from "./conformance.ts";
import { duckdbEngine } from "./duckdb.ts";

conformance({ name: "sqlite", open: (o) => createPool(o), param: () => "?", table: "okd_t" });
conformance({ name: "duckdb (ADR 060 skeleton)", open: (o) => createEmbeddedPool(duckdbEngine(), o), param: (n) => `$${n}`, table: "okd_t" });
