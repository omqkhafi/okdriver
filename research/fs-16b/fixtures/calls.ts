// The 40 call sites. The same text is used for every variant and every schema size.
import { db, type TableName } from "./builders";
import type { Id } from "./common";

declare const uid: Id<"users">;
declare const oid: Id<"orgs">;
declare const ordId: Id<"orders">;
declare const binId: Id<"warehouse_bins">;

// @call 01 select all columns, narrow table
export const c01 = await db.select("tags").rows();
// @call 02 select all columns, 10 columns
export const c02 = await db.select("users").rows();
// @call 03 column subset
export const c03 = await db.select("users").columns("users.id", "users.email", "users.age").rows();
// @call 04 where =, first
export const c04 = await db.select("users").columns("users.id", "users.name").where("users.email", "=", "a@b.c").first();
// @call 05 where > on nullable, where = boolean, orderBy, limit
export const c05 = await db.select("users").columns("users.id").where("users.age", ">", 18).where("users.is_active", "=", true).orderBy("users.id", "desc").limit(10).rows();
// @call 06 where in on an enum
export const c06 = await db.select("orders").columns("orders.id", "orders.status").where("orders.status", "in", ["paid", "shipped"]).rows();
// @call 07 where like
export const c07 = await db.select("products").columns("products.id", "products.sku").where("products.sku", "like", "AB%").rows();
// @call 08 where is null
export const c08 = await db.select("users").columns("users.id").where("users.deleted_at", "is", null).rows();
// @call 09 branded id and bigint comparison
export const c09 = await db.select("orders").columns("orders.id", "orders.total_cents", "orders.placed_at").where("orders.user_id", "=", uid).where("orders.total_cents", ">=", 100n).orderBy("orders.placed_at").limit(50).rows();
// @call 10 two operators on one table, first
export const c10 = await db.select("payments").columns("payments.id", "payments.method", "payments.paid_at").where("payments.method", "<>", "cash").where("payments.paid_at", "is", null).first();
// @call 11 one join, outbound foreign key
export const c11 = await db.select("orders").join("users", "orders.user_id", "users.id").columns("orders.id", "orders.status", "users.email").rows();
// @call 12 one join, inbound foreign key
export const c12 = await db.select("users").join("orders", "users.id", "orders.user_id").columns("users.name", "orders.total_cents").rows();
// @call 13 two joins
export const c13 = await db.select("order_items").join("orders", "order_items.order_id", "orders.id").join("users", "orders.user_id", "users.id").columns("order_items.qty", "orders.status", "users.email").rows();
// @call 14 three joins
export const c14 = await db.select("order_items").join("orders", "order_items.order_id", "orders.id").join("users", "orders.user_id", "users.id").join("orgs", "users.org_id", "orgs.id").columns("order_items.id", "orders.id", "users.id", "orgs.name").rows();
// @call 15 four joins and a where on a joined column
export const c15 = await db.select("order_items").join("products", "order_items.product_id", "products.id").join("categories", "products.category_id", "categories.id").join("orders", "order_items.order_id", "orders.id").join("users", "orders.user_id", "users.id").columns("order_items.qty", "products.title", "categories.name", "orders.status", "users.email").where("categories.slug", "=", "tools").rows();
// @call 16 left join, nullable columns
export const c16 = await db.select("users").leftJoin("addresses", "users.id", "addresses.user_id").columns("users.id", "addresses.city", "addresses.line2").rows();
// @call 17 inner join then left join
export const c17 = await db.select("orders").join("users", "orders.user_id", "users.id").leftJoin("payments", "orders.id", "payments.order_id").columns("orders.id", "users.name", "payments.amount", "payments.method").rows();
// @call 18 where on joined columns
export const c18 = await db.select("orders").join("users", "orders.user_id", "users.id").columns("orders.id", "users.email").where("users.is_active", "=", true).where("users.role", "in", ["admin", "member"]).rows();
// @call 19 join without a column list (all columns of both)
export const c19 = await db.select("categories").join("products", "categories.id", "products.category_id").rows();
// @call 20 junction table, two joins
export const c20 = await db.select("products").join("product_tags", "products.id", "product_tags.product_id").join("tags", "product_tags.tag_id", "tags.id").columns("products.sku", "tags.name").rows();
// @call 21 wide table (36 columns), subset and where
export const c21 = await db.select("ledger_entries").columns("ledger_entries.id", "ledger_entries.f02_int", "ledger_entries.f05_ts", "ledger_entries.f06_json", "ledger_entries.f33_bool").where("ledger_entries.f03_bool", "=", true).rows();
// @call 22 wide table, all columns
export const c22 = await db.select("ledger_entries").rows();
// @call 23 table 120 of the schema, join
export const c23 = await db.select("warehouse_bins").join("products", "warehouse_bins.product_id", "products.id").columns("warehouse_bins.code", "products.title").rows();
// @call 24 table 250 of the schema, two joins
export const c24 = await db.select("inventory_snapshots").join("warehouse_bins", "inventory_snapshots.bin_id", "warehouse_bins.id").join("products", "inventory_snapshots.product_id", "products.id").columns("inventory_snapshots.qty", "warehouse_bins.zone", "products.sku").rows();
// @call 25 table 499 of the schema, join, left join, where
export const c25 = await db.select("webhook_deliveries").join("orgs", "webhook_deliveries.org_id", "orgs.id").leftJoin("users", "webhook_deliveries.user_id", "users.id").columns("webhook_deliveries.id", "webhook_deliveries.status", "orgs.slug", "users.email").where("webhook_deliveries.status", "=", "failed").rows();
// @call 26 insert, required columns only
export const c26 = await db.insert("users").values({ org_id: oid, email: "a@b.c", name: "A" }).exec();
// @call 27 insert with optional columns, returning
export const c27 = await db.insert("users").values({ org_id: oid, email: "a@b.c", name: "A", age: 30, role: "admin", tags: ["x"], deleted_at: null }).returning("id", "created_at").rows();
// @call 28 insert with a bigint and an enum, returning
export const c28 = await db.insert("orders").values({ user_id: uid, org_id: oid, total_cents: 500n, status: "paid" }).returning("id", "status", "placed_at").rows();
// @call 29 insert with a json value, returning a nullable json column
export const c29 = await db.insert("orgs").values({ name: "n", slug: "s", settings: { a: [1, "x", null] } }).returning("id", "settings").rows();
// @call 30 insert into the wide table, 13 required columns
export const c30 = await db.insert("ledger_entries").values({ org_id: oid, account: "a", f01_text: "", f04_numeric: "1", f07_text: "", f10_numeric: "1", f13_text: "", f16_numeric: "1", f19_text: "", f22_numeric: "1", f25_text: "", f28_numeric: "1", f31_text: "" }).returning("id").rows();
// @call 31 insert, table 499
export const c31 = await db.insert("webhook_deliveries").values({ org_id: oid, url: "u", payload: {} }).returning("id", "status", "attempts").rows();
// @call 32 insert, generated primary key
export const c32 = await db.insert("audit_log").values({ actor_id: uid, org_id: oid, action: "login", detail: { ip: "1" } }).returning("id", "at").rows();
// @call 33 insert, uuid primary key with default
export const c33 = await db.insert("sessions").values({ user_id: uid, ip: "1.1.1.1", expires_at: new Date() }).returning("id").rows();
// @call 34 update, set one column, where on the primary key
export const c34 = await db.update("users").set({ name: "B" }).where("id", "=", uid).exec();
// @call 35 update, several columns, two wheres, returning
export const c35 = await db.update("orders").set({ status: "shipped", shipped_at: new Date() }).where("id", "=", ordId).where("status", "=", "paid").returning("id", "status", "shipped_at").rows();
// @call 36 update, set a nullable column to null
export const c36 = await db.update("users").set({ age: null }).where("is_active", "=", false).exec();
// @call 37 update, wide table
export const c37 = await db.update("ledger_entries").set({ f02_int: 1, f05_ts: null, f06_json: {} }).where("account", "=", "x").returning("id", "f02_int").rows();
// @call 38 update, table 250
export const c38 = await db.update("inventory_snapshots").set({ qty: 3 }).where("bin_id", "=", binId).returning("id", "qty").rows();

function selectAll<T extends TableName>(table: T) { return db.select(table) }
async function someRows<T extends TableName>(table: T) { return await db.select(table).limit(1).rows() }
// @call 39 generic helper over any table name, builder returned
export const c39 = selectAll("orders");
// @call 40 generic helper over any table name, rows returned
export const c40 = await someRows("orgs");
