// What is generated, and which fields each reader hands to its subclass.
import type { Target } from "./generate.ts";

const CONTRACTS = "../../../src/platform/contracts/index.ts";
/** As seen from a reader in src/engines/<engine>/. */
const SRC_CONTRACTS = "../../platform/contracts/index.ts";

/** What the hand-written core of src/engines/postgres reads of each server message. */
export const POSTGRES_BACKEND: Target = {
  table: "spec/protocol/postgres.json",
  engine: "postgres",
  version: "3.0",
  direction: "backend",
  className: "PostgresBackendReader",
  contracts: SRC_CONTRACTS,
  consume: {
    Authentication: ["code"],
    BackendKeyData: ["pid", "secret"],
    ParameterStatus: ["name", "value"],
    ReadyForQuery: ["status"],
    RowDescription: ["fieldCount", "fields", "fields.name", "fields.typeOid"],
    DataRow: ["columnCount", "columns", "columns.value"],
    CommandComplete: ["tag"],
    ErrorResponse: ["fields", "fields.code", "fields.value"],
    CopyInResponse: [],
    CopyOutResponse: [],
  },
  hot: ["DataRow", "RowDescription", "CommandComplete", "ReadyForQuery"],
  cached: ["RowDescription"],
  guarded: ["DataRow"],
};

/** Every field of the client messages: the check of the tables against what the hand-written core sends. */
export const POSTGRES_FRONTEND: Target = {
  table: "spec/protocol/postgres.json",
  engine: "postgres",
  version: "3.0",
  direction: "frontend",
  className: "PostgresFrontendReader",
  contracts: CONTRACTS,
  consume: {
    Startup: ["protocol", "parameters", "parameters.name", "parameters.value"],
    CancelRequest: ["code", "pid", "secret"],
    Parse: ["statement", "query", "typeCount", "types", "types.typeOid"],
    Bind: ["portal", "statement", "formatCount", "formats", "formats.format", "parameterCount", "parameters", "parameters.value", "resultFormatCount", "resultFormats", "resultFormats.format"],
    Describe: ["kind", "name"],
    Execute: ["portal", "maxRows"],
    Sync: [],
    CopyFail: ["message"],
    Terminate: [],
  },
};

// CLIENT_PROTOCOL_41, which the client always names.
const PROTOCOL_41 = 0x200;

/** What the hand-written core of src/engines/mysql-family reads of each server packet. */
export const MYSQL_BACKEND: Target = {
  table: "spec/protocol/mysql-family.json",
  engine: "mysql",
  version: "10",
  direction: "backend",
  className: "MysqlFamilyBackendReader",
  contracts: SRC_CONTRACTS,
  capabilities: PROTOCOL_41,
  consume: {
    Greeting: ["protocolVersion", "serverVersion", "connectionId", "capabilitiesHigh"],
    AuthMoreData: ["header", "data"],
    Ok: ["affectedRows", "status", "info"],
    Err: ["errorCode", "sqlState", "message"],
    ColumnCount: ["columnCount"],
    ColumnDefinition41: ["name", "charset", "type", "flags"],
    TextRow: ["values", "values.value"],
    EndOfRows: ["affectedRows", "status", "info"],
  },
};

/** Every field of the client packets. MariaDB forks the handshake, so it has a reader of its own. */
const mysqlFrontend = (engine: "mysql" | "mariadb", className: string): Target => ({
  table: "spec/protocol/mysql-family.json",
  engine,
  version: "10",
  direction: "frontend",
  className,
  contracts: CONTRACTS,
  consume: {
    HandshakeResponse41: ["capabilities", "maxPacket", "charset", ...(engine === "mariadb" ? ["extendedCapabilities"] : []), "user", "authLength", "auth", "database", "authPlugin"],
    ComQuit: ["command"],
    ComInitDb: ["command", "database"],
    ComQuery: ["command", "sql"],
    ComPing: ["command"],
    ComResetConnection: ["command"],
  },
});
export const MYSQL_FRONTEND = mysqlFrontend("mysql", "MysqlFrontendReader");
export const MARIADB_FRONTEND = mysqlFrontend("mariadb", "MariadbFrontendReader");

export const OUTPUTS: readonly { readonly target: Target; readonly file: string }[] = [
  { target: POSTGRES_BACKEND, file: "src/engines/postgres/reader.ts" },
  { target: POSTGRES_FRONTEND, file: "tools/gen-protocol/generated/postgres-frontend.ts" },
  { target: MYSQL_BACKEND, file: "src/engines/mysql-family/reader.ts" },
  { target: MYSQL_FRONTEND, file: "tools/gen-protocol/generated/mysql-frontend.ts" },
  { target: MARIADB_FRONTEND, file: "tools/gen-protocol/generated/mariadb-frontend.ts" },
];
