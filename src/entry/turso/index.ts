// `okdriver/turso`: Turso Database in process, composed with the platform (ADR 047). The caller gives
// the connect function, so the driver imports no binding.
import { tursoEngine, type TursoConnect, type TursoDatabase } from "../../engines/sqlite-service/turso.ts";
import { createServicePool, type PoolOptions, type ServicePool } from "../../platform/index.ts";

export { capabilities } from "./capabilities.ts";

/** One connection by default: a second writer on one database only waits for the first. */
export function createPool(config: PoolOptions & { readonly connect: TursoConnect }): ServicePool {
  return createServicePool(tursoEngine(config.connect), config);
}
export { tursoEngine, type TursoConnect, type TursoDatabase };
