import { run, sql } from "../api/postgres.ts";

export const inList = (ids: number[]) => run(sql`select id from orders where id in (${sql.use(sql.list(ids))})`);
export const equalsAny = (ids: number[]) => run(sql`select id from orders where id = any(${ids}::bigint[])`);
export const literalList = (a: string, b: string) => run(sql`select id from orders where status in (${sql.use(sql.list([a, b]))})`);
export const multiRowInsert = (rows: { order: number; sku: string; qty: number }[]) =>
  run(sql`insert into order_items (order_id, sku, quantity, price)
    values ${sql.use(sql.join(rows.map((r) => sql`(${r.order}, ${r.sku}, ${r.qty}, default)`), ", "))} returning id`);
export const valuesGuard = (rows: { order: number; sku: string }[], tenant: string) =>
  run(sql`insert into order_items (order_id, sku, quantity, price)
    select v.order_id, v.sku, 1, 0 from (values ${sql.use(sql.join(rows.map((r) => sql`(${r.order}::bigint, ${r.sku})`), ", "))}) v(order_id, sku)
    where exists (select 1 from orders o where o.id = v.order_id and o.tenant_id = ${tenant})`);
export const batchUpdate = (rows: { id: number; total: string }[]) =>
  run(sql`update orders as o set total = v.total from (values ${sql.use(sql.join(rows.map((r) => sql`(${r.id}::bigint, ${r.total}::numeric)`), ", "))}) v(id, total)
    where o.id = v.id returning o.id`);
export const emptyOrList = (ids: number[]) =>
  run(sql`select id from orders where ${sql.use(ids.length === 0 ? sql`false` : sql`id in (${sql.use(sql.list(ids))})`)}`);
const COLUMNS = ["id", "email", "name"] as const;
export const constantColumns = () => run(sql`select ${sql.use(sql.join(COLUMNS.map((c) => sql.id(c)), ", "))} from users`);
export const unionPerQueue = (queues: string[]) =>
  run(sql`${sql.use(sql.join(queues.map((q) => sql`(select id from jobs where queue = ${q} limit 1)`), " union all "))}`);
