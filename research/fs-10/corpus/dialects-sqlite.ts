import { run, sql } from "../api/sqlite.ts";

export const liteUpsert = (key: string, status: string) =>
  run(sql`insert into idempotency (key, status) values (${key}, ${status}) on conflict (key) do update set status = excluded.status returning ${sql.use(sql.id("key"))}`);
export const liteRows = (rows: { a: string }[]) => run(sql`insert into audit_entries (actor) values ${sql.use(sql.join(rows.map((r) => sql`(${r.a})`), ", "))}`);
export const liteBraces = () => run(sql`select json_extract('{"a?":1}', '$."a?"') -- ?`);
