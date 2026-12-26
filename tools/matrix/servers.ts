// The three server engines as containers, set up as the CI job `contract` sets them up.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Box, type Stack } from "./docker.ts";

export type ServerEngine = "postgres" | "mysql" | "mariadb";

export interface Server {
  readonly box: Box;
  /** host:port/user/database, as the test suites take it. */
  readonly address: string;
  readonly version: string;
}

export const VARIABLE = { postgres: "OKDRIVER_PG", mysql: "OKDRIVER_MYSQL", mariadb: "OKDRIVER_MARIADB" } as const;

export async function startServer(stack: Stack, engine: ServerEngine, image: string): Promise<Server> {
  if (engine === "postgres") {
    // The password is for what logs in with one behind a pooler; over TCP every login is trusted.
    const box = stack.run("db", image, { env: { POSTGRES_HOST_AUTH_METHOD: "trust", POSTGRES_PASSWORD: "throwaway", POSTGRES_DB: "okd" }, ports: [5432] });
    await box.ready("pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-d", "okd");
    // The users of the password logins (tests/contract/recorder-auth.test.ts): every other login stays trusted.
    const lines = readFileSync(join(import.meta.dir, "../../tests/contract/pg_hba.logins.conf"), "utf8");
    box.exec("sh", "-c", 'printf "%s" "$1" | cat - "$PGDATA/pg_hba.conf" > /tmp/hba && cat /tmp/hba > "$PGDATA/pg_hba.conf"', "sh", lines);
    box.exec("psql", "-U", "postgres", "-d", "okd", "-tAc", "select pg_reload_conf()");
    return { box, address: `127.0.0.1:${box.port(5432)}/postgres/okd`, version: `PostgreSQL ${box.exec("psql", "-U", "postgres", "-d", "okd", "-tAc", "show server_version").split(" ")[0]}` };
  }
  const MARIA = engine === "mariadb";
  const prefix = MARIA ? "MARIADB" : "MYSQL";
  const box = stack.run("db", image, { env: { [`${prefix}_ALLOW_EMPTY_${MARIA ? "ROOT_" : ""}PASSWORD`]: "yes", [`${prefix}_DATABASE`]: "okd", [`${prefix}_ROOT_HOST`]: "%" }, ports: [3306] });
  if (MARIA) await box.ready("healthcheck.sh", "--connect", "--innodb_initialized");
  else await box.ready("mysql", "-h", "127.0.0.1", "-e", "select 1");
  // For the reference traces (ADR 080): where the server has caching_sha2_password, it makes its RSA keys
  // only at a start, so it is loaded and the server started once more.
  if (MARIA && box.exec("sh", "-c", "ls /usr/lib/mysql/plugin/auth_mysql_sha2.so 2>/dev/null || true") !== "") {
    box.exec("mariadb", "-e", "install soname 'auth_mysql_sha2'");
    box.restart();
    await box.ready("healthcheck.sh", "--connect", "--innodb_initialized");
  }
  const version = box.exec(MARIA ? "mariadb" : "mysql", "-N", "-e", "select version()");
  return { box, address: `127.0.0.1:${box.port(3306)}/root/okd`, version: `${MARIA ? "MariaDB" : "MySQL"} ${version.replace(/-MariaDB.*$/, "")}` };
}
