// `okdriver/libsql`: libSQL server over HTTP or WebSocket, composed with the platform (ADR 047).
import { libsqlEngine, type LibsqlOptions } from "../../engines/sqlite-service/libsql.ts";
import { createServicePool, type ServicePool, type ServicePoolConfig } from "../../platform/index.ts";

export { capabilities } from "./capabilities.ts";

export function createPool(config: ServicePoolConfig & LibsqlOptions & { readonly url: string }): ServicePool {
  return createServicePool(libsqlEngine(config.url, config), { max: 10, ...config });
}
export { libsqlEngine };
