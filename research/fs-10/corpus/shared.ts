// Fragments used from other files.
import { sql } from "../api/postgres.ts";

export const USER_COLUMNS = sql`u.id, u.email, u.name, u.role, u.created_at`;
export const alive = sql`u.deleted_at is null`;
export const DB_NOW = sql`(extract(epoch from now()) * 1000)::bigint`;
export const inTenant = (tenant: string) => sql`u.tenant_id = ${tenant}`;
export function page(limit: number, offset: number) {
  return sql`limit ${limit} offset ${offset}`;
}
export const BAD_COLUMNS = sql`u.id, u.nickname`;
