import { run, sql } from "../api/postgres.ts";

export const pointSelect = (key: string) => run(sql`select key, tenant_id, status, claim, response, expires_at from idempotency where key = ${key}`);
export const longUpsert = (queue: string, key: string, payload: string, attempts: number) =>
  run(sql`insert into jobs (queue, key, payload, attempts) values (${queue}, ${key}, ${payload}, ${attempts})
    on conflict (key) do update set payload = excluded.payload, attempts = greatest(coalesce(jobs.attempts, 0), excluded.attempts)`);
export const claimSkipLocked = (queue: string) =>
  run(sql`select * from jobs where queue = ${queue} and (status = 'ready' or run_at < now()) order by run_at limit 1 for update skip locked`);
export const fencedInsertSelect = (queue: string, payload: string, key: string) =>
  run(sql`insert into jobs (queue, payload) select ${queue}, ${payload}::jsonb
    where exists (select 1 from idempotency where idempotency.key = ${key} for share) on conflict do nothing`);
export const updateReturningFence = (claim: string, key: string) =>
  run(sql`update idempotency set claim = ${claim} where key = ${key} and status = 'pending' returning claim`);
export const claimSubquery = (worker: string) =>
  run(sql`update jobs set claimed_by = ${worker} where id = (select id from jobs where status = 'ready' order by id for update skip locked limit 1) returning id, payload`);
export const orderedQueueClaim = (worker: string, queue: string) =>
  run(sql`update jobs as j set claimed_by = ${worker}, status = 'running' where j.id = (
      select c.id from jobs c where c.queue = ${queue} and c.status = 'ready'
        and not exists (select 1 from jobs b where b.queue = c.queue and b.status = 'running' and b.id < c.id)
      order by c.run_at, c.id limit 1 for update skip locked)
    returning j.id as "id", j.claimed_by as "claimedBy", j.run_at as "runAt"`);
export const insertAndNotify = (queue: string, payload: string, channel: string) =>
  run(sql`insert into jobs (queue, payload) values (${queue}, ${payload}) on conflict do nothing returning id, pg_notify(${channel}, '')`);
export const jsonExclusion = (queue: string, seen: string) =>
  run(sql`select j.id from jobs j where j.queue = ${queue} and j.key not in (select json_array_elements_text(${seen}::text::json))`);
export const setConfigStamp = (tenant: string, user: string) =>
  run(sql`select set_config('app.tenant_id', ${tenant}, true), set_config('app.user_id', ${user}, true)`);
export const advisoryLock = (name: string) => run(sql`select pg_advisory_xact_lock(hashtextextended(${name}, 0))`);
export const notify = (channel: string) => run(sql`select pg_notify(${channel}, '')`);
export const hybridSearch = (query: string, tenant: string) =>
  run(sql`(select id, title from documents where tenant_id = ${tenant} and search @@ plainto_tsquery(${query}) limit 20)
    union (select d.id, d.title from documents d where d.tenant_id = ${tenant} order by d.updated_at desc nulls last limit 20)`);
export const recursiveGuard = (root: number) =>
  run(sql`with recursive descendants as (
      select o.id, o.user_id from orders o where o.id = ${root}
      union all select o.id, o.user_id from orders o join descendants d on o.user_id = d.id)
    select count(*)::text from descendants`);
export const windowRank = (tenant: string) =>
  run(sql`select o.id, row_number() over (partition by o.user_id order by o.created_at desc) as rn from orders o where o.tenant_id = ${tenant}`);
export const aggregate = (tenant: string, minimum: number) =>
  run(sql`select status, date_trunc('day', created_at) as day, count(*)::text as n, sum(total) as total from orders
    where tenant_id = ${tenant} group by status, day having count(*) > ${minimum} order by day, total desc limit 100`);
export const lateralInclude = (tenant: string) =>
  run(sql`select u.id, i.items from users u
    left join lateral (select coalesce(json_agg(x.item order by x.ord), '[]') as items from (
      select json_build_array(o.id, o.total) as item, row_number() over () as ord from orders o where o.user_id = u.id limit 10) x) i on true
    where u.tenant_id = ${tenant}`);
export const keysetPage = (cursor: number) =>
  run(sql`with c as (select created_at, id from orders where id = ${cursor})
    (select o.id, o.created_at from orders o join c on true where (o.created_at, o.id) > (c.created_at, c.id) order by o.created_at, o.id limit 50)
    union all select null, null where not exists (select 1 from c)`);
export const limitedDelete = (n: number) =>
  run(sql`delete from jobs as j where (j.tableoid, j.ctid) in (select s.tableoid, s.ctid from jobs s where s.status = 'done' limit ${n})`);
export const otherSchema = (actor: string) => run(sql`insert into audit.entries (actor, action) values (${actor}, 'login') returning seq, at`);
export const jsonOperators = (path: string) => run(sql`select profile ->> 'city', profile @> ${path}::jsonb from users where profile ? 'city'`);
export const catalog = (schema: string) => run(sql`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = ${schema} limit 100`);
export const existsRead = (email: string) => run(sql`select exists(select 1 from users t where t.email = ${email})::text`);
export const insertDefaults = () => run(sql`insert into audit.entries (actor, action) values (default, default) returning seq`);
