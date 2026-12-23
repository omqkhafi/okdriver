// Captures schema/snapshot.json from the PostgreSQL 19.0 catalog.
import { writeFileSync } from "node:fs";
import { startPostgres } from "./pg.ts";

const { db, stop } = await startPostgres();
const rows = (await db`
  select n.nspname as schema, c.relname as table, a.attname as column, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull as not_null
  from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid
  where c.relkind in ('r','p','v','m') and a.attnum > 0 and not a.attisdropped and n.nspname not in ('pg_catalog','information_schema','pg_toast')
  order by 1, 2, a.attnum`) as { schema: string; table: string; column: string; type: string; not_null: boolean }[];
const [version] = (await db.unsafe("show server_version")) as [{ server_version: string }];
const tables: Record<string, Record<string, { type: string; notNull: boolean }>> = {};
for (const r of rows) (tables[`${r.schema}.${r.table}`] ??= {})[r.column] = { type: r.type, notNull: r.not_null };
writeFileSync(new URL("../schema/snapshot.json", import.meta.url), JSON.stringify({ serverVersion: version.server_version, tables }, null, 1) + "\n");
await stop();
console.log(version.server_version, Object.keys(tables).length, "tables");
