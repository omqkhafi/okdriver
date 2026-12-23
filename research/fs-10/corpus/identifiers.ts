import { run, sql } from "../api/postgres.ts";

const SCHEMA = "audit";
const TABLE = `${"entries"}`;
export const qualified = (actor: string) => run(sql`select seq from ${sql.use(sql.id(SCHEMA, TABLE))} where actor = ${actor}`);
const SORT = { email: "email", created: "created_at" } as const;
export const sortColumn = (by: keyof typeof SORT) => run(sql`select id from users order by ${sql.use(sql.id(SORT[by]))}`);
export const ternaryName = (archive: boolean) => run(sql`select actor from ${sql.use(sql.id("audit", archive ? "entries" : "entries"))}`);
export const ternaryColumn = (byEmail: boolean, value: string) => run(sql`select id from users where ${sql.use(sql.id(byEmail ? "email" : "name"))} = ${value}`);
export const rawExpression = (tenant: string) => run(sql`select ${sql.use(sql.raw("count(*) filter (where status = 'paid')"))} from orders where tenant_id = ${tenant}`);
