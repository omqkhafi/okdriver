// `okdriver/mariadb`: the engine, the TCP transport and the platform, composed (ADR 047).
import { mariadb } from "../../engines/mariadb/index.ts";
import { createWirePool, type Pool, type WirePoolConfig } from "../../platform/index.ts";
import { tcpTransport, type TcpOptions } from "../../transports/index.ts";

export { capabilities } from "./capabilities.ts";

export function createPool(config: WirePoolConfig & TcpOptions): Pool {
  return createWirePool(mariadb, tcpTransport(config), config);
}
export { mariadb };
