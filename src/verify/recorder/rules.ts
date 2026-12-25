// What a recording may hold (ADR 079). The recorder keeps by list: a field is written only as far as its
// entry here says, and a field with no entry is not written at all. It never searches for a secret.
//
// The readers hand every field to this table, credentials included, so that a wrong entry shows in the
// planted-secret test.

/**
 * - `keep`: as it is. For types, flags, counts and the recorder's own placeholders.
 * - `value`: a parameter or a cell. `"*"`, or null; kept only with `values`.
 * - `statement`: statement text. `"*"`; kept only with `values`.
 * - `mask`: server text, a name. `"*"`, with no option to keep it. The empty string stays empty.
 * - `drop`: a credential or a part of proving one, and bytes no rule reads. Not written, with no option.
 * - `code`, `severity`, `tag`, `tx-state`, `parameter`, `setting`: kept only in that form or from that
 *   list, else `"*"`.
 */
export type Disposition = "keep" | "value" | "statement" | "mask" | "drop" | "code" | "severity" | "tag" | "tx-state" | "parameter" | "setting";

export interface Rules {
  /** By `Message.field`. */
  readonly fields: Readonly<Record<string, Disposition>>;
  /** Session parameters whose name is written. */
  readonly parameters: ReadonlySet<string>;
  /** Those among them whose value is written too: nothing that names a user, a database or a schema. */
  readonly settings: ReadonlySet<string>;
}

const messages: Readonly<Record<string, Readonly<Record<string, Disposition>>>> = {
  // PostgreSQL, client.
  Startup: { protocol: "keep", "params.name": "parameter", "params.value": "setting" },
  CancelRequest: { pid: "keep", secret: "drop" },
  AuthResponse: { data: "drop" },
  Query: { sql: "statement" },
  Parse: { statement: "keep", sql: "statement", paramTypes: "keep" },
  Bind: { portal: "keep", statement: "keep", paramFormats: "keep", values: "value", resultFormats: "keep" },
  Describe: { kind: "keep", name: "keep" },
  Execute: { portal: "keep", maxRows: "keep" },
  Close: { kind: "keep", name: "keep" },
  CopyData: { data: "drop" },
  CopyFail: { text: "mask" },
  FunctionCall: { function: "keep", data: "drop" },
  // PostgreSQL, server.
  Authentication: { data: "drop" },
  BackendKeyData: { pid: "keep", secret: "drop" },
  ParameterStatus: { name: "parameter", value: "setting" },
  ReadyForQuery: { status: "keep" },
  RowDescription: {
    "columns.name": "mask",
    "columns.table": "keep",
    "columns.attribute": "keep",
    "columns.type": "keep",
    "columns.size": "keep",
    "columns.modifier": "keep",
    "columns.format": "keep",
  },
  DataRow: { values: "value" },
  CommandComplete: { tag: "tag" },
  ParameterDescription: { paramTypes: "keep" },
  ErrorResponse: { severity: "severity", severityName: "severity", code: "code", present: "keep", text: "mask" },
  NoticeResponse: { severity: "severity", severityName: "severity", code: "code", present: "keep", text: "mask" },
  NotificationResponse: { pid: "keep", channel: "mask", text: "mask" },
  CopyInResponse: { format: "keep", columnFormats: "keep" },
  CopyOutResponse: { format: "keep", columnFormats: "keep" },
  CopyBothResponse: { format: "keep", columnFormats: "keep" },
  NegotiateProtocolVersion: { version: "keep", options: "mask" },
  FunctionCallResponse: { value: "value" },
  // MySQL family, server.
  Greeting: { protocol: "keep", id: "keep", flags: "keep", extFlags: "keep", charset: "keep", status: "keep", salt: "drop", salt2: "drop", plugin: "drop" },
  AuthSwitchRequest: { data: "drop" },
  AuthMoreData: { data: "drop" },
  Ok: { affectedRows: "keep", lastInsertId: "mask", status: "keep", warnings: "keep", info: "mask", "state.kind": "keep", "state.name": "parameter", "state.value": "setting", "state.tx": "tx-state", "state.other": "mask" },
  EndOfRows: { affectedRows: "keep", lastInsertId: "mask", status: "keep", warnings: "keep", info: "mask", "state.kind": "keep", "state.name": "parameter", "state.value": "setting", "state.tx": "tx-state", "state.other": "mask" },
  Eof: { warnings: "keep", status: "keep" },
  Err: { errno: "keep", code: "code", text: "mask" },
  LocalInfileRequest: { file: "mask" },
  ColumnCount: { columns: "keep", metadata: "keep" },
  ColumnDefinition: { catalog: "mask", schema: "mask", table: "mask", orgTable: "mask", name: "mask", orgName: "mask", extended: "mask", charset: "keep", type: "keep", flags: "keep", decimals: "drop", columnLength: "drop", defaultValue: "drop" },
  Row: { values: "value" },
  BinaryRow: { values: "value" },
  PrepareOk: { id: "keep", columns: "keep", params: "keep", warnings: "keep" },
  Statistics: { text: "mask" },
  // MySQL family, client.
  HandshakeResponse41: { flags: "keep", extFlags: "keep", maxPacket: "keep", charset: "keep", user: "mask", auth: "drop", database: "mask", plugin: "drop", attributes: "mask", extra: "drop" },
  SSLRequest: { flags: "keep" },
  ComInitDb: { database: "mask" },
  ComQuery: { attributeTypes: "keep", attributes: "value", sql: "statement" },
  ComFieldList: { table: "mask", wildcard: "mask" },
  ComStmtPrepare: { sql: "statement" },
  ComStmtExecute: { id: "keep", flags: "keep", iterations: "keep", paramTypes: "keep", values: "value", rest: "mask" },
  ComStmtSendLongData: { id: "keep", param: "keep", data: "value" },
  ComStmtClose: { id: "keep" },
  ComStmtReset: { id: "keep" },
  ComStmtFetch: { id: "keep", rows: "keep" },
  ComStmtBulkExecute: { id: "keep", flags: "keep", rest: "mask" },
  ComSetOption: { option: "keep" },
  ComProcessKill: { id: "mask" },
  ComChangeUser: { data: "drop" },
  LocalData: { data: "drop" },
  Command: { code: "keep", data: "drop" },
  // A message of a type no rule names.
  Unknown: { code: "keep", data: "drop" },
};

export const RULES: Rules = {
  fields: Object.fromEntries(Object.entries(messages).flatMap(([message, fields]) => Object.entries(fields).map(([field, how]) => [`${message}.${field}`, how]))),
  parameters: new Set([
    // PostgreSQL startup parameters and ParameterStatus.
    "user", "database", "options", "replication", "application_name", "client_encoding", "server_encoding", "server_version", "DateStyle", "IntervalStyle", "TimeZone", "integer_datetimes", "standard_conforming_strings", "default_transaction_read_only", "in_hot_standby", "is_superuser", "session_authorization", "search_path", "scram_iterations", "extra_float_digits",
    // MySQL-family session tracking.
    "autocommit", "character_set_client", "character_set_connection", "character_set_results", "time_zone", "transaction_isolation", "transaction_read_only", "tx_isolation", "tx_read_only",
  ]),
  settings: new Set([
    "client_encoding", "server_encoding", "server_version", "DateStyle", "IntervalStyle", "integer_datetimes", "standard_conforming_strings", "default_transaction_read_only", "in_hot_standby", "extra_float_digits",
    "autocommit", "character_set_client", "character_set_connection", "character_set_results", "transaction_isolation", "transaction_read_only", "tx_isolation", "tx_read_only",
  ]),
};

const SEVERITIES = new Set(["ERROR", "FATAL", "PANIC", "WARNING", "NOTICE", "DEBUG", "INFO", "LOG"]);
const COMMANDS = new Set(
  "ALTER ANALYZE BEGIN CALL CHECKPOINT CLOSE CLUSTER COMMENT COMMIT COPY CREATE DEALLOCATE DECLARE DELETE DISCARD DO DROP EXPLAIN FETCH GRANT IMPORT INSERT LISTEN LOAD LOCK MERGE MOVE NOTIFY PREPARE REASSIGN REFRESH REINDEX RELEASE RESET REVOKE ROLLBACK SAVEPOINT SECURITY SELECT SET SHOW START TRUNCATE UNLISTEN UPDATE VACUUM".split(" "),
);
/** The second and third words of a tag, such as `DROP TABLE` or `CREATE MATERIALIZED VIEW`. */
const OBJECTS = new Set(
  "ACCESS AGGREGATE ALL CAST COLLATION CONSTRAINT CONVERSION CURSOR DATA DATABASE DEFAULT DOMAIN EVENT EXTENSION FOREIGN FUNCTION GROUP INDEX LABEL LANGUAGE LARGE MAPPING MATERIALIZED METHOD OBJECT OPERATOR OWNED POLICY PREPARED PRIVILEGES PROCEDURE PUBLICATION ROLE ROUTINE RULE SCHEMA SEQUENCE SERVER STATISTICS SUBSCRIPTION SYSTEM TABLE TABLESPACE TEMPORARY TEXT SEARCH TRANSACTION TRANSFORM TRIGGER TYPE USER VIEW WRAPPER CONFIGURATION DICTIONARY PARSER TEMPLATE CLASS FAMILY PLANS SAVEPOINT CONSTRAINTS".split(" "),
);

export function isTag(text: string): boolean {
  const words = text.split(" ");
  if (!COMMANDS.has(words[0]!)) return false;
  let at = 1;
  while (at < words.length && OBJECTS.has(words[at]!)) at++;
  return words.length - at <= 2 && words.slice(at).every((word) => /^\d{1,20}$/.test(word));
}

export const isCode = (text: string): boolean => /^[0-9A-Z]{5}$/.test(text);
export const isSeverity = (text: string): boolean => SEVERITIES.has(text);
/** The MySQL family's transaction state: eight flags. */
export const isTxState = (text: string): boolean => /^[TIrRwWsSL_]{8}$/.test(text);
