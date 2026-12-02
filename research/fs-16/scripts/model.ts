// The schema model: a few hand-written tables, three pinned tables, the rest generated from a seed.
// Table i depends only on (seed, i) and on tables before it, so the 1000-table schema starts with the 500-table one.
export type Kind =
  | { k: "pk"; uuid?: boolean } | { k: "fk"; to: string }
  | { k: "int" | "bigint" | "text" | "bool" | "ts" | "numeric" | "uuid" | "json" }
  | { k: "enum"; v: string[] } | { k: "arr"; of: "text" | "int" };
export interface ColM { name: string; kind: Kind; null?: boolean; def?: boolean; gen?: boolean }
export interface TableM { name: string; cols: ColM[] }
export const SEED = 16;

const pk = (uuid = false, gen = false): ColM => ({ name: "id", kind: { k: "pk", uuid }, def: !gen, gen });
const fk = (to: string, name = `${to.replace(/ies$/, "y").replace(/sses$/, "ss").replace(/ses$/, "s").replace(/s$/, "")}_id`, nul = false): ColM => ({ name, kind: { k: "fk", to }, null: nul });
const c = (name: string, k: any, o: Partial<ColM> = {}): ColM => ({ name, kind: typeof k === "string" ? ({ k } as Kind) : k, ...o });
const en = (name: string, v: string[], o: Partial<ColM> = {}) => c(name, { k: "enum", v }, o);

const HAND: TableM[] = [
  { name: "orgs", cols: [pk(), c("name", "text"), c("slug", "text"), en("plan", ["free", "team", "enterprise"], { def: true }), c("created_at", "ts", { def: true }), c("settings", "json", { null: true })] },
  { name: "users", cols: [pk(), fk("orgs"), c("email", "text"), c("name", "text"), c("age", "int", { null: true }), c("is_active", "bool", { def: true }), en("role", ["admin", "member", "guest"], { def: true }), c("created_at", "ts", { def: true }), c("deleted_at", "ts", { null: true }), c("tags", { k: "arr", of: "text" }, { def: true })] },
  { name: "categories", cols: [pk(), c("name", "text"), c("slug", "text"), c("position", "int", { def: true })] },
  { name: "products", cols: [pk(), fk("orgs"), fk("categories", "category_id", true), c("sku", "text"), c("title", "text"), c("price", "numeric"), c("stock", "int", { def: true }), c("attrs", "json", { null: true }), c("archived", "bool", { def: true })] },
  { name: "orders", cols: [pk(), fk("users"), fk("orgs"), en("status", ["pending", "paid", "shipped", "cancelled"], { def: true }), c("total_cents", "bigint"), c("note", "text", { null: true }), c("placed_at", "ts", { def: true }), c("shipped_at", "ts", { null: true })] },
  { name: "order_items", cols: [pk(), fk("orders"), fk("products"), c("qty", "int"), c("unit_price", "numeric")] },
  { name: "payments", cols: [pk(), fk("orders"), c("amount", "numeric"), en("method", ["card", "bank", "cash"]), c("provider_ref", "uuid", { null: true }), c("paid_at", "ts", { null: true })] },
  { name: "addresses", cols: [pk(), fk("users"), c("line1", "text"), c("line2", "text", { null: true }), c("city", "text"), c("country", "text"), c("is_default", "bool", { def: true })] },
  { name: "sessions", cols: [pk(true), fk("users"), c("ip", "text"), c("created_at", "ts", { def: true }), c("expires_at", "ts"), c("revoked", "bool", { def: true })] },
  { name: "audit_log", cols: [pk(false, true), fk("users", "actor_id", true), fk("orgs"), c("action", "text"), c("detail", "json"), c("at", "ts", { def: true })] },
  { name: "invoices", cols: [pk(), fk("orders"), c("number", "text"), c("issued_at", "ts", { def: true }), c("total", "numeric"), c("paid", "bool", { def: true })] },
  { name: "tags", cols: [pk(), c("name", "text"), c("slug", "text"), c("color", "text", { null: true })] },
  { name: "product_tags", cols: [pk(), fk("products"), fk("tags"), c("position", "int", { def: true })] },
];
const WIDE_KINDS = ["text", "int", "bool", "numeric", "ts", "json"] as const;
const WIDE: TableM = { name: "ledger_entries", cols: [pk(), fk("orgs"), c("account", "text"), ...Array.from({ length: 33 }, (_, i) => {
  const kind = WIDE_KINDS[i % 6]!; const nn = String(i + 1).padStart(2, "0");
  return c(`f${nn}_${kind}`, kind, i % 3 === 1 ? { null: true } : i % 3 === 2 ? { def: true } : {});
})] };
const PINNED: Record<number, TableM> = {
  60: WIDE,
  120: { name: "warehouse_bins", cols: [pk(), fk("orgs"), fk("products", "product_id", true), c("code", "text"), c("capacity", "int"), en("zone", ["a", "b", "c"])] },
  250: { name: "inventory_snapshots", cols: [pk(), fk("warehouse_bins", "bin_id"), fk("products"), c("qty", "int"), c("counted_at", "ts", { def: true }), fk("users", "counted_by", true)] },
  499: { name: "webhook_deliveries", cols: [pk(), fk("orgs"), fk("users", "user_id", true), c("url", "text"), en("status", ["queued", "sent", "failed"], { def: true }), c("attempts", "int", { def: true }), c("payload", "json"), c("created_at", "ts", { def: true })] },
};
const DOMAINS = "billing catalog crm hr iam media search support shipping tax subscription notification analytics content compliance pricing loyalty fraud partner procurement scheduling payroll reporting integration workflow".split(" ");
const ENTITIES = "accounts entries events items jobs limits logs mappings notes plans quotes rates rules settings snapshots tokens batches claims contracts documents exports imports invitations labels metrics offers policies queues requests reviews schedules segments statuses templates tickets transfers variants versions windows zones".split(" ");
const DATA: [string, Kind, Partial<ColM>][] = [
  ["name", { k: "text" }, {}], ["title", { k: "text" }, {}], ["description", { k: "text" }, { null: true }], ["code", { k: "text" }, {}], ["slug", { k: "text" }, {}],
  ["email", { k: "text" }, {}], ["url", { k: "text" }, { null: true }], ["notes", { k: "text" }, { null: true }], ["external_id", { k: "text" }, { null: true }],
  ["status", { k: "enum", v: ["draft", "active", "archived"] }, { def: true }], ["priority", { k: "enum", v: ["low", "normal", "high", "urgent"] }, { def: true }],
  ["amount", { k: "numeric" }, {}], ["rate", { k: "numeric" }, { null: true }], ["qty", { k: "int" }, {}], ["score", { k: "int" }, { null: true }], ["version", { k: "int" }, { def: true }],
  ["total_cents", { k: "bigint" }, {}], ["counter", { k: "bigint" }, { def: true }], ["is_active", { k: "bool" }, { def: true }], ["is_deleted", { k: "bool" }, { def: true }],
  ["created_at", { k: "ts" }, { def: true }], ["updated_at", { k: "ts" }, { def: true }], ["deleted_at", { k: "ts" }, { null: true }], ["starts_at", { k: "ts" }, {}], ["ends_at", { k: "ts" }, { null: true }],
  ["ref", { k: "uuid" }, {}], ["trace_id", { k: "uuid" }, { null: true }], ["metadata", { k: "json" }, { null: true }], ["payload", { k: "json" }, {}],
  ["labels", { k: "arr", of: "text" }, { def: true }], ["weights", { k: "arr", of: "int" }, { null: true }],
];
function rng(i: number) { let a = (Math.imul(SEED, 2654435761) ^ Math.imul(i + 1, 40503)) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }

function generated(i: number): TableM {
  const r = rng(i);
  const name = `${DOMAINS[i % 25]}_${ENTITIES[Math.floor(i / 25) % 40]}${i >= 1000 ? `_${Math.floor(i / 1000)}` : ""}`;
  const x = r();
  const n = x < 0.15 ? 4 + Math.floor(r() * 3) : x < 0.7 ? 7 + Math.floor(r() * 8) : x < 0.95 ? 15 + Math.floor(r() * 10) : 25 + Math.floor(r() * 16);
  const cols: ColM[] = [pk(i % 17 === 5)];
  const nfk = Math.min(i, 1 + Math.floor(r() * 4)); const used = new Set<number>();
  for (let k = 0; k < nfk; k++) { const t = Math.floor(i * r() * r()); if (used.has(t)) continue; used.add(t); cols.push({ name: "", kind: { k: "fk", to: `#${t}` }, null: r() < 0.3 }) }
  const pool = [...DATA]; let extra = 0;
  while (cols.length < n) {
    if (!pool.length) { cols.push({ name: `attr_${++extra}`, kind: { k: "text" }, null: true }); continue }
    const [nm, kind, o] = pool.splice(Math.floor(r() * pool.length), 1)[0]!; cols.push({ name: nm, kind, ...o });
  }
  return { name, cols };
}

export function buildModel(size: number): TableM[] {
  const tables: TableM[] = [];
  for (let i = 0; i < size; i++) tables.push(HAND[i] ?? PINNED[i] ?? generated(i));
  // resolve "#index" foreign keys now that every name exists
  for (const t of tables) for (const col of t.cols) if (col.kind.k === "fk" && col.kind.to.startsWith("#")) {
    const to = tables[Number(col.kind.to.slice(1))]!.name;
    col.kind = { k: "fk", to }; col.name = `${to.replace(/ies$/, "y").replace(/sses$/, "ss").replace(/ses$/, "s").replace(/s$/, "")}_id`;
  }
  return tables;
}

const byName = (ts: TableM[]) => new Map(ts.map((t) => [t.name, t]));
export function pkType(t: TableM) { const p = t.cols[0]!.kind as { k: "pk"; uuid?: boolean }; return `${p.uuid ? "Uuid" : "Id"}<"${t.name}">` }
/** TS text of the value type of a column, null included. */
export function tsOf(ts: Map<string, TableM>, t: TableM, col: ColM, noNull = false): string {
  const k = col.kind; let s: string;
  switch (k.k) {
    case "pk": s = pkType(t); break;
    case "fk": s = pkType(ts.get(k.to)!); break;
    case "int": s = "number"; break; case "bigint": s = "bigint"; break; case "text": s = "string"; break; case "bool": s = "boolean"; break;
    case "ts": s = "Date"; break; case "numeric": s = "string"; break; case "uuid": s = "string"; break; case "json": s = "JsonValue"; break;
    case "enum": s = noNull ? [...k.v].sort().map((v) => JSON.stringify(v)).join(" | ") : k.v.map((v) => JSON.stringify(v)).join(" | "); break;
    case "arr": s = k.of === "text" ? "string[]" : "number[]"; break;
  }
  return col.null && !noNull ? `${s} | null` : s;
}
export const flagsOf = (col: ColM) => [col.kind.k === "pk" ? "p" : "", col.def ? "d" : "", col.gen ? "g" : ""].filter(Boolean);
