import { run, sql } from "../api/mysql.ts";

export const myUpsert = (key: string, status: string) =>
  run(sql`insert into ${sql.use(sql.id("idempotency"))} (${sql.use(sql.id("key"))}, status) values (${key}, ${status}) on duplicate key update status = values(status)`);
export const myClaim = (queue: string) => run(sql`select id from jobs where queue = ${queue} limit 1 for update skip locked`);
export const myQuestionText = (id: number) => run(sql`select 'who?' as q, 'it\\'s?' as r from jobs where id = ${id} # really?`);
export const myList = (ids: number[]) => run(sql`select id from jobs where id in (${sql.use(sql.list(ids))})`);
export const myQuotedSlot = (name: string) => run(sql`select id from users where name like '%${name}%'`);
