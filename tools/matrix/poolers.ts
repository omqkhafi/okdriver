// The poolers in front of one backend each. The settings are those of research/fs-19, fs-20 and fs-24,
// without the passwords: the driver has no password login, so every pooler that can be told to take a
// client without one is told to. Each listens for the driver on the port that `startPooler` returns.
import { copyFileSync, mkdtempSync, chmodSync, writeFileSync } from "node:fs";
import { createHash, createHmac } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { docker, until, type Box, type Stack } from "./docker.ts";
import type { Target } from "./report.ts";
import type { Server } from "./servers.ts";

type Backend = Server & { readonly image: string };

export interface Pooler {
  readonly box: Box;
  readonly address: string;
  /** ProxySQL only: runs statements on the admin interface and returns the rows. */
  readonly admin?: (sql: string) => string;
  /** ProxySQL only: runs one statement as a client of its own, through ProxySQL. */
  readonly client?: (sql: string) => string;
}

function directory(files: Readonly<Record<string, string>>): string {
  const at = mkdtempSync(join(tmpdir(), "okdm-"));
  chmodSync(at, 0o755);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(at, name), content);
    chmodSync(join(at, name), 0o644);
  }
  return at;
}

async function pgbouncerImage(target: Target): Promise<string> {
  const { url, sha256 } = target.source!;
  const tag = `okdm/pgbouncer:${target.version}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const tarball = Buffer.from(await response.arrayBuffer());
  const got = createHash("sha256").update(tarball).digest("hex");
  if (got !== sha256) throw new Error(`${url}: sha256 is ${got}, expected ${sha256}`);
  const context = mkdtempSync(join(tmpdir(), "okdm-build-"));
  writeFileSync(join(context, "pgbouncer.tar.gz"), tarball);
  // Behind a proxy that re-signs TLS, apt needs that proxy's CA. Empty elsewhere.
  const ca = process.env.OKDRIVER_MATRIX_BUILD_CA;
  if (ca === undefined) writeFileSync(join(context, "ca.crt"), "");
  else copyFileSync(ca, join(context, "ca.crt"));
  const proxy = ca === undefined ? [] : ["--build-arg", `APT_PROXY=${process.env.HTTPS_PROXY ?? ""}`];
  docker(["build", "-q", "--network", "host", "--build-arg", `BASE=${target.image}`, ...proxy, "-f", join(import.meta.dir, "pgbouncer.Dockerfile"), "-t", tag, context]);
  return tag;
}

async function pgbouncer(stack: Stack, target: Target): Promise<Pooler> {
  const mode = target.mode!;
  const config = directory({
    "pgbouncer.ini": `[databases]
okd = host=db port=5432 dbname=okd pool_size=1

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = 6432
auth_type = trust
auth_file = /etc/pgbouncer/userlist.txt
pool_mode = ${mode}
default_pool_size = 1
server_tls_sslmode = disable
logfile = /dev/stdout
unix_socket_dir =
`,
    "userlist.txt": `"postgres" ""\n`,
  });
  const box = stack.run("pooler", await pgbouncerImage(target), { ports: [6432], options: ["-u", "65534:65534", "-v", `${config}:/etc/pgbouncer:ro`], command: ["/etc/pgbouncer/pgbouncer.ini"] });
  return { box, address: `127.0.0.1:${box.port(6432)}/postgres/okd` };
}

async function pgdog(stack: Stack, target: Target): Promise<Pooler> {
  const config = directory({
    "pgdog.toml": `[general]
host = "0.0.0.0"
port = 6432
pooler_mode = "${target.mode}"
default_pool_size = 1
min_pool_size = 1
auth_type = "trust"

[[databases]]
name = "okd"
host = "db"
port = 5432
`,
    "users.toml": `[[users]]\nname = "postgres"\ndatabase = "okd"\npassword = "throwaway"\npool_size = 1\n`,
  });
  const box = stack.run("pooler", target.image!, { ports: [6432], options: ["-v", `${config}:/pgdog:ro`] });
  return { box, address: `127.0.0.1:${box.port(6432)}/postgres/okd` };
}

async function odyssey(stack: Stack, target: Target): Promise<Pooler> {
  const config = directory({
    "odyssey.conf": `unix_socket_dir "/tmp"
unix_socket_mode "0644"
log_format "%p %t %l [%i %s] (%c) %m\\n"
log_to_stdout yes
daemonize no
locks_dir "/tmp/odyssey"
listen {
  host "*"
  port 6432
}
storage "postgres_server" {
  type "remote"
  host "db"
  port 5432
  tls "disable"
}
database "okd" {
  user "postgres" {
    authentication "none"
    storage "postgres_server"
    storage_user "postgres"
    storage_password "throwaway"
    pool "${target.mode}"
    pool_size 1
    client_fwd_error yes
  }
}
`,
  });
  const box = stack.run("pooler", target.image!, { ports: [6432], options: ["-v", `${config}/odyssey.conf:/etc/odyssey/odyssey.conf:ro`] });
  return { box, address: `127.0.0.1:${box.port(6432)}/postgres/okd` };
}

/** Supavisor keeps its tenants in a database of its own and always asks the client for a password. */
async function supavisor(stack: Stack, target: Target, backend: Backend): Promise<Pooler> {
  const meta = stack.run("meta", backend.image, { env: { POSTGRES_PASSWORD: "postgres" } });
  await meta.ready("pg_isready", "-h", "127.0.0.1", "-U", "postgres");
  meta.exec("psql", "-U", "postgres", "-c", "create schema _supavisor");
  const env = {
    RLIMIT_NOFILE: "", PORT: "4000", PROXY_PORT_TRANSACTION: "6543", PROXY_PORT_SESSION: "5452",
    DATABASE_URL: "ecto://postgres:postgres@meta:5432/postgres", CLUSTER_POSTGRES: "true",
    SECRET_KEY_BASE: "1234567890".repeat(14), VAULT_ENC_KEY: "12345678901234567890123456789032",
    API_JWT_SECRET: "dev", METRICS_JWT_SECRET: "dev", REGION: "local", ERL_AFLAGS: "-proto_dist inet_tcp",
  };
  const box = stack.run("pooler", target.image!, { env, ports: [4000, 6543], command: ["sh", "-c", "/app/bin/migrate && /app/bin/server"] });
  const api = `http://127.0.0.1:${box.port(4000)}/api`;
  await until("the Supavisor API did not answer", async () => {
    if (!(await fetch(`${api}/health`)).ok) throw new Error(box.log().slice(-600));
  });
  const part = (o: object): string => Buffer.from(JSON.stringify(o)).toString("base64url");
  const signed = `${part({ alg: "HS256", typ: "JWT" })}.${part({ role: "anon", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  const jwt = `${signed}.${createHmac("sha256", "dev").update(signed).digest("base64url")}`;
  const tenant = {
    db_host: "db", db_port: 5432, db_database: "okd", ip_version: "auto", enforce_ssl: false, require_user: false,
    auth_query: "SELECT rolname, rolpassword FROM pg_authid WHERE rolname=$1;", default_pool_size: 1,
    users: [{ db_user: "postgres", db_password: "throwaway", pool_size: 1, mode_type: target.mode, is_manager: true }],
  };
  const made = await fetch(`${api}/tenants/okdt`, { method: "PUT", headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" }, body: JSON.stringify({ tenant }) });
  if (!made.ok) throw new Error(`Supavisor tenant: HTTP ${made.status} ${(await made.text()).slice(0, 300)}`);
  return { box, address: `127.0.0.1:${box.port(6543)}/postgres.okdt/okd` };
}

async function proxysql(stack: Stack, target: Target): Promise<Pooler> {
  // `server_version` is what the image's own proxysql.cnf ships; without the line it is another.
  const config = directory({
    "proxysql.cnf": `datadir="/var/lib/proxysql"
admin_variables=
{
  admin_credentials="admin:admin"
  mysql_ifaces="0.0.0.0:6032"
}
mysql_variables=
{
  interfaces="0.0.0.0:6033"
  server_version="5.5.30"
  monitor_enabled="false"
}
mysql_servers=( { address="db", port=3306, hostgroup=0, max_connections=1 } )
mysql_users=( { username="root", password="", default_hostgroup=0 } )
`,
  });
  const box = stack.run("pooler", target.image!, { ports: [6033], options: ["-v", `${config}/proxysql.cnf:/etc/proxysql.cnf:ro`] });
  const admin = (sql: string): string => box.exec("mysql", "-h127.0.0.1", "-P6032", "-uadmin", "-padmin", "-N", "-e", sql);
  const client = (sql: string): string => box.exec("mysql", "-h127.0.0.1", "-P6033", "-uroot", "-N", "-e", sql);
  await box.ready("mysql", "-h127.0.0.1", "-P6032", "-uadmin", "-padmin", "-e", "select 1");
  return { box, admin, client, address: `127.0.0.1:${box.port(6033)}/root/okd` };
}

async function maxscale(stack: Stack, target: Target, backend: Server): Promise<Pooler> {
  backend.box.exec("mariadb", "-e", "create user mx@'%' identified by 'throwaway'; grant select on mysql.* to mx@'%'; grant show databases, replication client, slave monitor on *.* to mx@'%'");
  // `transaction` is MaxScale's connection sharing on one routing connection (research/fs-24, maxshared).
  const sharing = target.mode === "transaction";
  const config = directory({
    "maxscale.cnf": `[maxscale]
threads=1
admin_secure_gui=false

[s1]
type=server
address=db
port=3306
${sharing ? "max_routing_connections=1\npersistpoolmax=1\npersistmaxtime=60s\n" : ""}
[mon]
type=monitor
module=mariadbmon
servers=s1
user=mx
password=throwaway
monitor_interval=1s

[svc]
type=service
router=readconnroute
router_options=running
servers=s1
enable_root_user=true
user=mx
password=throwaway
${sharing ? "idle_session_pool_time=0s\nmultiplex_timeout=30s\n" : ""}
[lst]
type=listener
service=svc
protocol=MariaDBClient
port=4006
`,
  });
  const box = stack.run("pooler", target.image!, { ports: [4006], options: ["-v", `${config}/maxscale.cnf:/etc/maxscale.cnf:ro`] });
  return { box, address: `127.0.0.1:${box.port(4006)}/root/okd` };
}

const START: Readonly<Record<string, (stack: Stack, target: Target, backend: Backend) => Promise<Pooler>>> = { pgbouncer, pgdog, odyssey, supavisor, proxysql, maxscale };

export const startPooler = (stack: Stack, target: Target, backend: Backend): Promise<Pooler> => START[target.pooler!]!(stack, target, backend);
