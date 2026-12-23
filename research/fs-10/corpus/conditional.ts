import { run, sql } from "../api/postgres.ts";

export const optionalFilter = (status: string | null, limit: number) => {
  const where = status === null ? sql.empty : sql`where status = ${status}`;
  return run(sql`select id, status from orders ${sql.use(where)} order by id desc limit ${limit}`);
};
export const optionalAndList = (tenant: string | null, prefix: string | null, latest: boolean, limit: number | null) =>
  run(sql`select ${sql.use(latest ? sql`distinct on (queue) ` : sql.empty)} queue, key from jobs
    where true ${sql.use(tenant ? sql`and tenant_id = ${tenant}` : sql.empty)} ${sql.use(prefix ? sql`and (key = ${prefix} or key like ${prefix} || '/%')` : sql.empty)}
    order by queue ${sql.use(limit ? sql`limit ${limit}` : sql.empty)}`);
export const orderDirection = (direction: "asc" | "desc") =>
  run(sql`select id, total from orders order by total ${sql.use(direction === "desc" ? sql`desc nulls last` : sql`asc`)}`);
const ORDER = { newest: sql`created_at desc`, total: sql`total desc`, id: sql`id` } as const;
export const orderLookup = (key: keyof typeof ORDER) => run(sql`select id from orders order by ${sql.use(ORDER[key])}`);
const LOCK = { none: sql.empty, update: sql` for update`, share: sql` for share`, skip: sql` for update skip locked` } as const;
export const lockSuffix = (lock: keyof typeof LOCK, id: number) => run(sql`select * from orders where id = ${id}${sql.use(LOCK[lock])}`);
export const conflictMode = (key: string, status: string, overwrite: boolean) =>
  run(sql`insert into idempotency (key, status, expires_at) values (${key}, ${status}, now())
    on conflict (key) ${sql.use(overwrite ? sql`do update set status = excluded.status` : sql`do nothing`)}`);
export const correlatedSameText = (withUser: boolean, id: number) =>
  run(sql`select o.id ${sql.use(withUser ? sql`, u.email` : sql.empty)} from orders o
    ${sql.use(withUser ? sql`join users u on u.id = o.user_id` : sql.empty)} where o.id = ${id}`);
export const joinedOptionals = (status: string | null, user: number | null, since: string | null) => {
  const filters = [
    sql`true`,
    status ? sql`status = ${status}` : sql.empty,
    user ? sql`user_id = ${user}` : sql.empty,
    since ? sql`created_at >= ${since}` : sql.empty,
  ] as const;
  return run(sql`select id from orders where ${sql.use(sql.join(filters, " and "))}`);
};
export const rowLockWait = (wait: boolean) => {
  const mode = wait ? "" : " nowait";
  return run(sql`select id from jobs for update${sql.use(sql.raw(mode))}`);
};
export const includeArchived = (options: { archived: boolean }) =>
  run(sql`select id from users u where ${sql.use(options.archived ? sql`true` : sql`u.deleted_at is null`)}`);
