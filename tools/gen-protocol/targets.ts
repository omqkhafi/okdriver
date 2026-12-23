// What is generated, and which fields each reader hands to its subclass.
import type { Target } from "./generate.ts";

const CONTRACTS = "../../../src/platform/contracts/index.ts";

/** What the hand-written core of src/engines/postgres reads of each server message. */
export const POSTGRES_BACKEND: Target = {
  table: "spec/protocol/postgres.json",
  engine: "postgres",
  version: "3.0",
  direction: "backend",
  className: "PostgresBackendReader",
  contracts: CONTRACTS,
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

export const OUTPUTS: readonly { readonly target: Target; readonly file: string }[] = [
  { target: POSTGRES_BACKEND, file: "tools/gen-protocol/generated/postgres-backend.ts" },
  { target: POSTGRES_FRONTEND, file: "tools/gen-protocol/generated/postgres-frontend.ts" },
];
