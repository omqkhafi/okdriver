// `okdriver/sqlite`: the embedded engine and the platform, composed (ADR 047).
import { sqliteEngine, type SqliteOptions } from "../../engines/sqlite/index.ts";
import { createEmbeddedPool, type Pool, type PoolOptions } from "../../platform/index.ts";

export { capabilities } from "./capabilities.ts";

export function createPool(config: PoolOptions & SqliteOptions = {}): Pool {
  return createEmbeddedPool(sqliteEngine(config), config);
}
export { sqliteEngine };
