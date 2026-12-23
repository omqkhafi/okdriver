import { run, sql } from "../api/postgres.ts";

export const letAccumulation = (status: string | null) => {
  let query = sql`select id from orders where true`;
  if (status) query = sql`${sql.use(query)} and status = ${status}`;
  return run(query);
};
export const mutatedArray = (paid: boolean) => {
  const parts = [sql`true`];
  if (paid) parts.push(sql`status = 'paid'`);
  return run(sql`select id from orders where ${sql.use(sql.join(parts, " and "))}`);
};
const SHARED_ORDER = { value: sql`id` };
SHARED_ORDER.value = sql`total`;
export const mutatedObject = () => run(sql`select id from orders order by ${sql.use(SHARED_ORDER.value)}`);
export const shadowed = (id: number) => {
  const sql2 = sql;
  {
    const sql = (strings: TemplateStringsArray, ...values: number[]) => sql2`select id from orders where id = ${values[0]!} ${sql2.use(sql2.raw(strings.length > 1 ? "and true" : ""))}`;
    return run(sql`not the toy tag ${id}`);
  }
};
export const correlatedRewritten = (user: number | null) =>
  run(sql`select o.id ${sql.use(user !== null ? sql`, u.email` : sql.empty)} from orders o
    ${sql.use(user === null ? sql.empty : sql`join users u on u.id = o.user_id`)}`);
export const reassignedCondition = (flag: boolean) => {
  let on = flag;
  const column = on ? sql`u.email` : sql`o.id`;
  on = !on;
  return run(sql`select ${sql.use(column)} from orders o ${sql.use(on ? sql.empty : sql`join users u on u.id = o.user_id`)}`);
};
const flip = (o: { joined: boolean }) => {
  o.joined = !o.joined;
};
export const changedByCall = (start: boolean) => {
  const options = { joined: start };
  const column = options.joined ? sql`u.email` : sql`o.id`;
  flip(options);
  return run(sql`select ${sql.use(column)} from orders o ${sql.use(options.joined ? sql.empty : sql`join users u on u.id = o.user_id`)}`);
};
const LOOKUP = { key: sql`id` } as const;
export const aliasedObject = () => {
  const alias = LOOKUP as { key: typeof LOOKUP.key };
  alias.key = sql`total`;
  return run(sql`select id from orders order by ${sql.use(LOOKUP.key)}`);
};
export const castPush = () => {
  const parts = [sql`true`] as const;
  (parts as unknown as ReturnType<typeof sql>[]).push(sql`status = 'paid'`);
  return run(sql`select id from orders where ${sql.use(sql.join(parts, " and "))}`);
};
const pick = (n: number) => {
  const big = n > 1;
  return big ? sql`total` : sql`id`;
};
export const helperTwice = (a: number, b: number) => run(sql`select ${sql.use(pick(a))}, ${sql.use(pick(b))} from orders`);
export const mergeRows = (id: number) =>
  run(sql`merge into orders o using (select ${id}::bigint as id) s on o.id = s.id when matched then update set status = 'seen' when not matched then do nothing`);
export const returningOldNew = (id: number) => run(sql`update orders set status = 'paid' where id = ${id} returning old.status, new.status`);
export const reassignedParameter = (id: number) => {
  id = id + 1;
  return run(sql`select id from orders where id = ${id}`);
};
export const dollarText = (id: number) => run(sql`select '$1 off' as label, $tag$ $2 $tag$ as quoted from orders where id = ${id}`);
export const questionOperator = (key: string) => run(sql`select id from users where profile ?| array[${key}] and name <> 'who?'`);
export const commentedSlot = (id: number) => run(sql`select id from orders -- by id $9
  where id = ${id} /* $8 */`);
export const aliasColumns = () => run(sql`select s.total_amount from (select sum(total) as total_amount from orders) s`);
export const orderByAlias = () => run(sql`select status, count(*) as n from orders group by status order by n desc`);
export const wholeRow = () => run(sql`select json_agg(o order by o.id) from orders o`);
export const functionSource = (n: number) => run(sql`select g.n, gs from generate_series(1, ${n}) as gs, unnest(array[1]) as g(n)`);
