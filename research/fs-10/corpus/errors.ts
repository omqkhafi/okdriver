import { run, sql } from "../api/postgres.ts";

export const unknownTable = (id: number) => run(sql`select id from invoices where id = ${id}`);
export const unknownColumn = (id: number) => run(sql`select nickname from users where id = ${id}`);
export const unknownInBranch = (byName: boolean) => run(sql`select id from users ${sql.use(byName ? sql`order by surname` : sql.empty)}`);
export const unknownInsertColumn = (name: string) => run(sql`insert into tenants (id, title) values (gen_random_uuid(), ${name})`);
export const unknownSetColumn = (id: number) => run(sql`update orders set paid_at = now() where id = ${id}`);
export const unknownAlias = (id: number) => run(sql`select o.id from orders x where x.id = ${id}`);
export const unknownExcluded = (key: string) => run(sql`insert into idempotency (key, status, expires_at) values (${key}, 'x', now()) on conflict (key) do update set status = excluded.state`);
export const unknownReturning = (id: number) => run(sql`delete from orders where id = ${id} returning archived_at`);
export const unknownThroughCte = () => run(sql`with paid as (select id, total from orders) select p.status from paid p`);
export const unknownCorrelated = (tenant: string) => run(sql`select u.id from users u where exists (select 1 from orders o where o.user_id = u.id and o.owner = ${tenant})`);
export const quotedSlot = (name: string) => run(sql`select id from users where name like '%${name}%'`);
export const trailingWhere = (status: string | null) => run(sql`select id from orders where ${sql.use(status ? sql`status = ${status}` : sql.empty)}`);
export const onlyWhenBoth = (join: boolean, email: boolean) =>
  run(sql`select o.id from orders o ${sql.use(join ? sql`join users u on u.id = o.user_id` : sql.empty)}
    ${sql.use(email ? sql`order by u.email` : sql.empty)}`);
export const impossiblePair = (email: string | null) =>
  run(sql`select o.id from orders o ${sql.use(email != null ? sql`join users u on u.id = o.user_id` : sql.empty)}
    ${sql.use(typeof email === "string" ? sql`where u.email = ${email}` : sql.empty)}`);
