// A short conversation of a reference driver, for the wire recorder (ADR 079):
// tests/contract/recorder-auth.test.ts runs it through the fault proxy. It logs in with a password, which our
// driver does not do yet, and puts each planted text where the server will see it.
//
//   bun conformance/record.ts '{"driver":"pg", ...}'
import mariadb from "mariadb";
import mysql from "mysql2/promise";
import pg from "pg";
import type { Script } from "./record-script.ts";

const s = JSON.parse(process.argv[2]!) as Script;
const at = { host: s.host, port: s.port, user: s.user, password: s.password, database: s.database };
let refused = 0;
const refusal = (work: Promise<unknown>): Promise<unknown> => work.catch(() => void refused++);

async function postgres(): Promise<void> {
  const client = new pg.Client({ ...at, application_name: s.application });
  await client.connect();
  if (s.only === "text" || s.only === "binary") await client.query({ text: "select $1::int4 as n", values: [7], binary: s.only === "binary" } as pg.QueryConfig);
  else if (s.only === undefined) {
    await client.query(`select $1::text as "${s.column}"`, [s.parameter]);
    await client.query({ name: s.statement, text: "select $1::int4 as n", values: [7] });
    await client.query({ name: s.statement, text: "select $1::int4 as n", values: [8] });
    await client.query(`select '${s.literal}'::text as v`);
    await client.query("create temporary table t (tag text unique)");
    await client.query("insert into t values ($1)", [s.cell]);
    await client.query("insert into t values ($1)", [s.duplicate]);
    await refusal(client.query("insert into t values ($1)", [s.duplicate]));
    await client.query("select tag from t");
    await refusal(client.query(`select '${s.cast}'::int`));
    await client.query(`do $$ begin raise notice '%', '${s.notice}'; end $$`);
  }
  await client.end();
}

async function family(): Promise<void> {
  // Over plaintext, `caching_sha2_password` in full asks the server for its public key: a test server's.
  const options = { ...at, connectAttributes: { okd: s.application }, allowPublicKeyRetrieval: true };
  const connection: any = s.driver === "mysql2" ? await mysql.createConnection(options) : await mariadb.createConnection(options);
  if (s.only === "text") await connection.query("select 7 as n");
  else if (s.only === "binary") await connection.execute("select 7 as n");
  else if (s.only === undefined) {
    await connection.query(`select ? as \`${s.column}\``, [s.parameter]);
    await connection.execute(`select ? as \`${s.column}\``, [s.parameter]);
    await connection.query(`select '${s.literal}' as v`);
    await connection.query("create temporary table t (n int primary key auto_increment, tag varchar(100) unique)");
    await connection.execute("insert into t (tag) values (?)", [s.cell]);
    await connection.query(`insert into t (tag) values ('${s.duplicate}')`);
    await refusal(connection.execute("insert into t (tag) values (?)", [s.duplicate]));
    await connection.execute("select n, tag from t where n > ?", [0]);
    await connection.query("select n, tag from t");
    await refusal(connection.query(`insert into t (n) values ('${s.cast}')`));
    await refusal(connection.query(`signal sqlstate '45000' set message_text = '${s.notice}'`));
    // Connector/Node.js sends many rows in one bulk command to a MariaDB server.
    if (s.driver === "mariadb") await connection.batch("insert into t (tag) values (?)", [[`${s.cell}1`], [`${s.cell}2`]]);
    await connection.ping();
  }
  await connection.end();
}

await (s.driver === "pg" ? postgres() : family());
console.log(refused);
