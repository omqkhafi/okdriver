// The engines of this repository, each with the scripted server of its protocol.
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { mysql } from "../../src/engines/mysql/index.ts";
import { postgres } from "../../src/engines/postgres/index.ts";
import { mariadbServer, mysqlServer, postgresServer, type SimTarget } from "../../src/verify/sim/index.ts";

export const TARGETS = {
  postgres: { engine: postgres, server: postgresServer },
  mysql: { engine: mysql, server: mysqlServer },
  mariadb: { engine: mariadb, server: mariadbServer },
} as const satisfies Record<string, SimTarget>;

export type TargetName = keyof typeof TARGETS;
export const TARGET_NAMES = Object.keys(TARGETS) as TargetName[];
