import { run, sql } from "../api/postgres.ts";
import { BAD_COLUMNS, DB_NOW, USER_COLUMNS, alive, inTenant, page } from "./shared.ts";
import * as unused from "./shared.ts";

const ORDERS = "orders";
const ordersTable = sql.id(ORDERS);
const openOrders = sql`${sql.use(ordersTable)} o`;
const itemTotals = sql`totals as (select order_id, sum(quantity * price) as amount from order_items group by order_id)`;
const owned = (alias: "o", user: number) => sql`${sql.use(sql.raw(alias))}.user_id = ${user}`;
function byStatus(status: string) {
  const column = sql`o.status`;
  return sql`${sql.use(column)} = ${status}`;
}

export const sharedColumns = (id: number) => run(sql`select ${sql.use(USER_COLUMNS)} from users u where u.id = ${id} and ${sql.use(alive)}`);
export const tenantPredicate = (tenant: string) => run(sql`select ${sql.use(USER_COLUMNS)} from users u where ${sql.use(inTenant(tenant))} and ${sql.use(alive)}`);
export const crossFilePage = (tenant: string, limit: number, offset: number) =>
  run(sql`select u.id from users u where ${sql.use(inTenant(tenant))} order by u.id ${sql.use(page(limit, offset))}`);
export const constantTable = (status: string) => run(sql`select o.id from ${sql.use(openOrders)} where o.status = ${status}`);
export const composedCte = (tenant: string) =>
  run(sql`with ${sql.use(itemTotals)} select o.id, t.amount from orders o join totals t on t.order_id = o.id where o.tenant_id = ${tenant}`);
export const literalArgument = (user: number) => run(sql`select o.id from orders o where ${sql.use(owned("o", user))}`);
export const nestedThree = (status: string, user: number) =>
  run(sql`select o.id from orders o where ${sql.use(sql`(${sql.use(byStatus(status))} and ${sql.use(sql`o.user_id = ${user}`)})`)}`);
export const rawConstantTable = (key: string) => run(sql`select status from ${sql.use(sql.raw("idempotency"))} where key = ${key}`);
export const nowExpression = (id: number) => run(sql`update jobs set run_at = to_timestamp(${sql.use(DB_NOW)} / 1000.0) where id = ${id}`);
export const badSharedColumn = (id: number) => run(sql`select ${sql.use(BAD_COLUMNS)} from users u where u.id = ${id}`);
export const exists = (email: string) => run(sql`select 1 from users u where u.email = ${email} and ${sql.use(alive)}`);
export const namespaceImport = () => run(sql`select ${sql.use(unused.USER_COLUMNS)} from users u`);
