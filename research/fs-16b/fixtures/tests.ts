// Type-level tests. Expected types are written by hand from the model in scripts/model.ts; they are not read from the
// schema the API reads. Equal is identity: an any, unknown or never result fails. Each @ts-expect-error must sit on a line
// that has an error, or TypeScript reports the directive itself as unused.
import type { Equal, Expect, Id, JsonValue, Uuid } from "./common";
import type * as C from "./calls";
import { db, type Select } from "./builders";

declare const uid: Id<"users">;
declare const oid: Id<"orgs">;
declare const ordId: Id<"orders">;

export type Equalities = [
  Expect<Equal<typeof C.c01, Array<{ "tags.id": Id<"tags">; "tags.name": string; "tags.slug": string; "tags.color": string | null }>>>, // @assert 01
  Expect<Equal<typeof C.c02, Array<{ "users.id": Id<"users">; "users.org_id": Id<"orgs">; "users.email": string; "users.name": string; "users.age": number | null; "users.is_active": boolean; "users.role": "admin" | "member" | "guest"; "users.created_at": Date; "users.deleted_at": Date | null; "users.tags": string[] }>>>, // @assert 02
  Expect<Equal<typeof C.c03, Array<{ "users.id": Id<"users">; "users.email": string; "users.age": number | null }>>>, // @assert 03
  Expect<Equal<typeof C.c04, { "users.id": Id<"users">; "users.name": string } | undefined>>, // @assert 04
  Expect<Equal<typeof C.c05, Array<{ "users.id": Id<"users"> }>>>, // @assert 05
  Expect<Equal<typeof C.c06, Array<{ "orders.id": Id<"orders">; "orders.status": "pending" | "paid" | "shipped" | "cancelled" }>>>, // @assert 06
  Expect<Equal<typeof C.c07, Array<{ "products.id": Id<"products">; "products.sku": string }>>>, // @assert 07
  Expect<Equal<typeof C.c08, Array<{ "users.id": Id<"users"> }>>>, // @assert 08
  Expect<Equal<typeof C.c09, Array<{ "orders.id": Id<"orders">; "orders.total_cents": bigint; "orders.placed_at": Date }>>>, // @assert 09
  Expect<Equal<typeof C.c10, { "payments.id": Id<"payments">; "payments.method": "card" | "bank" | "cash"; "payments.paid_at": Date | null } | undefined>>, // @assert 10
  Expect<Equal<typeof C.c11, Array<{ "orders.id": Id<"orders">; "orders.status": "pending" | "paid" | "shipped" | "cancelled"; "users.email": string }>>>, // @assert 11
  Expect<Equal<typeof C.c12, Array<{ "users.name": string; "orders.total_cents": bigint }>>>, // @assert 12
  Expect<Equal<typeof C.c13, Array<{ "order_items.qty": number; "orders.status": "pending" | "paid" | "shipped" | "cancelled"; "users.email": string }>>>, // @assert 13
  Expect<Equal<typeof C.c14, Array<{ "order_items.id": Id<"order_items">; "orders.id": Id<"orders">; "users.id": Id<"users">; "orgs.name": string }>>>, // @assert 14
  Expect<Equal<typeof C.c15, Array<{ "order_items.qty": number; "products.title": string; "categories.name": string; "orders.status": "pending" | "paid" | "shipped" | "cancelled"; "users.email": string }>>>, // @assert 15
  Expect<Equal<typeof C.c16, Array<{ "users.id": Id<"users">; "addresses.city": string | null; "addresses.line2": string | null }>>>, // @assert 16
  Expect<Equal<typeof C.c17, Array<{ "orders.id": Id<"orders">; "users.name": string; "payments.amount": string | null; "payments.method": "card" | "bank" | "cash" | null }>>>, // @assert 17
  Expect<Equal<typeof C.c18, Array<{ "orders.id": Id<"orders">; "users.email": string }>>>, // @assert 18
  Expect<Equal<typeof C.c19, Array<{ "categories.id": Id<"categories">; "categories.name": string; "categories.slug": string; "categories.position": number; "products.id": Id<"products">; "products.org_id": Id<"orgs">; "products.category_id": Id<"categories"> | null; "products.sku": string; "products.title": string; "products.price": string; "products.stock": number; "products.attrs": JsonValue | null; "products.archived": boolean }>>>, // @assert 19
  Expect<Equal<typeof C.c20, Array<{ "products.sku": string; "tags.name": string }>>>, // @assert 20
  Expect<Equal<typeof C.c21, Array<{ "ledger_entries.id": Id<"ledger_entries">; "ledger_entries.f02_int": number | null; "ledger_entries.f05_ts": Date | null; "ledger_entries.f06_json": JsonValue; "ledger_entries.f33_bool": boolean }>>>, // @assert 21
  Expect<Equal<typeof C.c22, Array<{
  "ledger_entries.id": Id<"ledger_entries">;
  "ledger_entries.org_id": Id<"orgs">;
  "ledger_entries.account": string;
  "ledger_entries.f01_text": string;
  "ledger_entries.f02_int": number | null;
  "ledger_entries.f03_bool": boolean;
  "ledger_entries.f04_numeric": string;
  "ledger_entries.f05_ts": Date | null;
  "ledger_entries.f06_json": JsonValue;
  "ledger_entries.f07_text": string;
  "ledger_entries.f08_int": number | null;
  "ledger_entries.f09_bool": boolean;
  "ledger_entries.f10_numeric": string;
  "ledger_entries.f11_ts": Date | null;
  "ledger_entries.f12_json": JsonValue;
  "ledger_entries.f13_text": string;
  "ledger_entries.f14_int": number | null;
  "ledger_entries.f15_bool": boolean;
  "ledger_entries.f16_numeric": string;
  "ledger_entries.f17_ts": Date | null;
  "ledger_entries.f18_json": JsonValue;
  "ledger_entries.f19_text": string;
  "ledger_entries.f20_int": number | null;
  "ledger_entries.f21_bool": boolean;
  "ledger_entries.f22_numeric": string;
  "ledger_entries.f23_ts": Date | null;
  "ledger_entries.f24_json": JsonValue;
  "ledger_entries.f25_text": string;
  "ledger_entries.f26_int": number | null;
  "ledger_entries.f27_bool": boolean;
  "ledger_entries.f28_numeric": string;
  "ledger_entries.f29_ts": Date | null;
  "ledger_entries.f30_json": JsonValue;
  "ledger_entries.f31_text": string;
  "ledger_entries.f32_int": number | null;
  "ledger_entries.f33_bool": boolean;
  }>>>, // @assert 22
  Expect<Equal<typeof C.c23, Array<{ "warehouse_bins.code": string; "products.title": string }>>>, // @assert 23
  Expect<Equal<typeof C.c24, Array<{ "inventory_snapshots.qty": number; "warehouse_bins.zone": "a" | "b" | "c"; "products.sku": string }>>>, // @assert 24
  Expect<Equal<typeof C.c25, Array<{ "webhook_deliveries.id": Id<"webhook_deliveries">; "webhook_deliveries.status": "queued" | "sent" | "failed"; "orgs.slug": string; "users.email": string | null }>>>, // @assert 25
  Expect<Equal<typeof C.c26, number>>, // @assert 26
  Expect<Equal<typeof C.c27, Array<{ id: Id<"users">; created_at: Date }>>>, // @assert 27
  Expect<Equal<typeof C.c28, Array<{ id: Id<"orders">; status: "pending" | "paid" | "shipped" | "cancelled"; placed_at: Date }>>>, // @assert 28
  Expect<Equal<typeof C.c29, Array<{ id: Id<"orgs">; settings: JsonValue | null }>>>, // @assert 29
  Expect<Equal<typeof C.c30, Array<{ id: Id<"ledger_entries"> }>>>, // @assert 30
  Expect<Equal<typeof C.c31, Array<{ id: Id<"webhook_deliveries">; status: "queued" | "sent" | "failed"; attempts: number }>>>, // @assert 31
  Expect<Equal<typeof C.c32, Array<{ id: Id<"audit_log">; at: Date }>>>, // @assert 32
  Expect<Equal<typeof C.c33, Array<{ id: Uuid<"sessions"> }>>>, // @assert 33
  Expect<Equal<typeof C.c34, number>>, // @assert 34
  Expect<Equal<typeof C.c35, Array<{ id: Id<"orders">; status: "pending" | "paid" | "shipped" | "cancelled"; shipped_at: Date | null }>>>, // @assert 35
  Expect<Equal<typeof C.c36, number>>, // @assert 36
  Expect<Equal<typeof C.c37, Array<{ id: Id<"ledger_entries">; f02_int: number | null }>>>, // @assert 37
  Expect<Equal<typeof C.c38, Array<{ id: Id<"inventory_snapshots">; qty: number }>>>, // @assert 38
  Expect<Equal<typeof C.c39, Select<"orders", never, never>>>, // @assert 39
  Expect<Equal<typeof C.c40, Array<{ "orgs.id": Id<"orgs">; "orgs.name": string; "orgs.slug": string; "orgs.plan": "free" | "team" | "enterprise"; "orgs.created_at": Date; "orgs.settings": JsonValue | null }>>>, // @assert 40
];

// negatives: each line must be an error
// @ts-expect-error unknown table
db.select("nope");
// @ts-expect-error unknown column
db.select("users").columns("users.nope");
// @ts-expect-error column of a table that is not in scope
db.select("users").columns("orders.id");
// @ts-expect-error join of a table with no foreign key to the scope
db.select("users").join("categories", "users.id", "categories.id");
// @ts-expect-error join on columns of different types
db.select("users").join("orders", "users.id", "orders.total_cents");
// @ts-expect-error join with the left column from the wrong table
db.select("users").join("orders", "users.email", "orders.user_id");
// @ts-expect-error where value of the wrong type
db.select("users").where("users.age", "=", "x");
// @ts-expect-error ordering operator on a boolean
db.select("users").where("users.is_active", ">", true);
// @ts-expect-error like on a number
db.select("users").where("users.age", "like", "1%");
// @ts-expect-error is null on a column that cannot be null
db.select("users").where("users.email", "is", null);
// @ts-expect-error in with a single value
db.select("orders").where("orders.status", "in", "paid");
// @ts-expect-error enum value that is not in the enum
db.select("orders").where("orders.status", "=", "lost");
// @ts-expect-error branded id of another table
db.select("orders").where("orders.user_id", "=", oid);
// @ts-expect-error insert without a required column
db.insert("users").values({ email: "x" });
// @ts-expect-error insert with an unknown column
db.insert("users").values({ org_id: oid, email: "x", name: "n", nope: 1 });
// @ts-expect-error insert into a generated column
db.insert("audit_log").values({ id: 1 as Id<"audit_log">, org_id: oid, action: "a", detail: {} });
// @ts-expect-error insert with a value of the wrong type
db.insert("users").values({ org_id: oid, email: "x", name: "n", age: "old" });
// @ts-expect-error update with an unknown column
db.update("users").set({ nope: 1 });
// @ts-expect-error update of a primary key
db.update("users").set({ id: uid });
// @ts-expect-error update where on a column of another table
db.update("users").where("total_cents", ">", 1n);
// @ts-expect-error returning a column the table does not have
db.insert("users").values({ org_id: oid, email: "x", name: "n" }).returning("nope");
// @ts-expect-error a column that was not selected
export const n22 = C.c11[0]!["users.age"];
// @ts-expect-error a left-joined column is nullable
export const n23: string = C.c16[0]!["addresses.city"];
// @ts-expect-error first() can be undefined
export const n24 = C.c04["users.id"];
// @ts-expect-error a string column read as a number
export const n25: number = C.c03[0]!["users.email"];
