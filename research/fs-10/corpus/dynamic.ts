import { run, sql, type Fragment } from "../api/postgres.ts";

type Filter = { and: Filter[] } | { column: "status"; value: string };
function tree(filter: Filter): Fragment {
  return "and" in filter ? sql`(${sql.use(sql.join(filter.and.map((f) => tree(f)), " and "))})` : sql`${sql.use(sql.id(filter.column))} = ${filter.value}`;
}
export const whereTree = (filter: Filter) => run(sql`select id from orders where ${sql.use(tree(filter))}`);
export const dynamicInsert = (row: Record<string, string>) =>
  run(sql`insert into users (${sql.use(sql.join(Object.keys(row).map((c) => sql.id(c)), ", "))}) values (${sql.use(sql.list(Object.values(row)))})`);
export const dynamicUpdate = (patch: Record<string, string>, id: number) =>
  run(sql`update users set ${sql.use(sql.join(Object.entries(patch).map(([c, v]) => sql`${sql.use(sql.id(c))} = ${v}`), ", "))} where id = ${id}`);
export const tableFromInput = (table: string) => run(sql`select * from ${sql.use(sql.id(table))} limit 10`);
export const userSql = (text: string) => run(sql`${sql.use(sql.raw(text))}`);
export const inlinedLimit = (limit: number) => run(sql`select id from orders limit ${sql.use(sql.raw(String(limit)))}`);
export const typedColumn = (column: "email" | "name") => run(sql`select ${sql.use(sql.id(column))} from users`);
export const pushLoop = (statuses: string[]) => {
  const parts: Fragment[] = [];
  for (const s of statuses) parts.push(sql`status = ${s}`);
  return run(sql`select id from orders where ${sql.use(sql.join(parts, " or "))}`);
};
export const branchingRows = (rows: { total: string | null }[]) =>
  run(sql`insert into orders (tenant_id, user_id, status, total) values ${sql.use(sql.join(rows.map((r) => sql`(gen_random_uuid(), 1, 'new', ${sql.use(r.total ? sql`${r.total}` : sql`default`)})`), ", "))}`);
export const fragmentParameter = (where: Fragment) => run(sql`select id from orders where ${sql.use(where)}`);
const builders: Record<string, () => Fragment> = { paid: () => sql`status = 'paid'` };
export const registry = (name: string) => run(sql`select id from orders where ${sql.use(builders[name]!())}`);
export const recursiveCount = (depth: number) => {
  const nest = (n: number): Fragment => (n === 0 ? sql`1` : sql`(${sql.use(nest(n - 1))} + 1)`);
  return run(sql`select ${sql.use(nest(depth))}`);
};
