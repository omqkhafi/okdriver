// `okdriver/d1`: the D1 binding engine and the platform, composed (ADR 047).
import { d1Engine, type D1Binding } from "../../engines/sqlite-service/d1.ts";
import { createServicePool, type PoolOptions, type ServicePool } from "../../platform/index.ts";

export { capabilities } from "./capabilities.ts";

export function createPool(config: PoolOptions & { readonly binding: D1Binding }): ServicePool {
  return createServicePool(d1Engine(config.binding), { max: 10, ...config });
}
export { d1Engine, type D1Binding };
