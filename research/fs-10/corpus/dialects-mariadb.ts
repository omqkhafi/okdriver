import { run, sql } from "../api/mariadb.ts";

export const mariaReturning = (queue: string, payload: string) => run(sql`insert into jobs (queue, payload) values (${queue}, ${payload}) returning id`);
export const mariaOptional = (queue: string | null) => run(sql`select id from ${sql.use(sql.id("jobs"))} ${sql.use(queue ? sql`where queue = ${queue}` : sql.empty)}`);
