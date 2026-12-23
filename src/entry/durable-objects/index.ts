// `okdriver/durable-objects`: the storage engine and the platform, composed (ADR 047).
import { durableObjectEngine, type DurableStorage } from "../../engines/sqlite-service/durable-object.ts";
import { createServicePool, type PoolOptions, type ServicePool } from "../../platform/index.ts";

export { capabilities } from "./capabilities.ts";

/** One session by default: the object runs one statement at a time. */
export function createPool(config: PoolOptions & { readonly storage: DurableStorage }): ServicePool {
  return createServicePool(durableObjectEngine(config.storage), config);
}
export { durableObjectEngine, type DurableStorage };
