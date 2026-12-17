// Renders schema.ts for one formulation: per-table row, insert and update interfaces plus lookup registries, read by api/<formulation>/layer.ts.
// Changed from FS-16: the inferred renderer is gone; "baseline" is FS-16's generated output byte for byte; A, B and C add registries (see FEATURES).
import { buildModel, pkType, tsOf, type ColM, type TableM } from "./model.ts";
import type { Formulation } from "./lib.ts";

export interface Stats { tables: number; columns: number; foreignKeys: number }
export function stats(ts: TableM[]): Stats { return { tables: ts.length, columns: ts.reduce((a, t) => a + t.cols.length, 0), foreignKeys: ts.reduce((a, t) => a + t.cols.filter((c) => c.kind.k === "fk").length, 0) } }
/** What each formulation's schema.ts carries beyond the baseline registries. */
export const FEATURES: Record<Formulation, { qops: boolean; on: boolean; opregs: boolean }> = { baseline: { qops: false, on: false, opregs: false }, A: { qops: true, on: false, opregs: false }, B: { qops: true, on: true, opregs: false }, C: { qops: false, on: true, opregs: true } };
const q = (s: string) => JSON.stringify(s);

/** What a column's value type allows, decided from the model (the kind), not from the type text the API reads. */
export function opClass(t: TableM, c: ColM, m: Map<string, TableM>): { ordered: boolean; like: boolean; nullable: boolean } {
  const k = c.kind; const nullable = !!c.null || k.k === "json"; // JsonValue itself contains null
  const idText = k.k === "pk" ? pkType(t) : k.k === "fk" ? pkType(m.get(k.to)!) : "";
  const stringy = k.k === "text" || k.k === "numeric" || k.k === "uuid" || k.k === "enum" || idText.startsWith("Uuid<");
  const numeric = k.k === "int" || k.k === "bigint" || k.k === "ts" || idText.startsWith("Id<");
  return { ordered: stringy || numeric, like: stringy, nullable };
}
/** Operator metadata aliases, emitted at the head of schema.ts (formulation A and later). One alias per class of column. */
export const OPS_ALIASES = [
  "type Eq<V> = { '=': V; '<>': V; in: readonly V[]; '>': never; '<': never; '>=': never; '<=': never; like: never; is: never };",
  "type EqN<V> = { '=': V; '<>': V; in: readonly V[]; '>': never; '<': never; '>=': never; '<=': never; like: never; is: null };",
  "type Ord<V> = { '=': V; '<>': V; in: readonly V[]; '>': V; '<': V; '>=': V; '<=': V; like: never; is: never };",
  "type OrdN<V> = { '=': V; '<>': V; in: readonly V[]; '>': V; '<': V; '>=': V; '<=': V; like: never; is: null };",
  "type Str<V> = { '=': V; '<>': V; in: readonly V[]; '>': V; '<': V; '>=': V; '<=': V; like: string; is: never };",
  "type StrN<V> = { '=': V; '<>': V; in: readonly V[]; '>': V; '<': V; '>=': V; '<=': V; like: string; is: null };",
].map((l) => l.replace(/'/g, '"')).join("\n");
const HEAD = `import type { Column as C, Id, Uuid, JsonValue } from "./common";\n`;

export function adjacency(ts: TableM[]) {
  const adj = new Map<string, Set<string>>(ts.map((t) => [t.name, new Set<string>()]));
  for (const t of ts) for (const c of t.cols) if (c.kind.k === "fk") { adj.get(t.name)!.add(c.kind.to); adj.get(c.kind.to)!.add(t.name) }
  return adj;
}

export function renderGenerated(ts: TableM[], f: Formulation = "baseline"): string {
  const m = new Map(ts.map((t) => [t.name, t]));
  const adj = adjacency(ts);
  const out = [HEAD, ...(FEATURES[f].qops ? [OPS_ALIASES, ""] : [])];
  const isGen = (c: ColM) => !!c.gen, isPk = (c: ColM) => c.kind.k === "pk";
  for (const t of ts) {
    out.push(`export interface ${t.name}_Row {`); for (const c of t.cols) out.push(`  ${c.name}: ${tsOf(m, t, c)};`); out.push("}");
    out.push(`export interface ${t.name}_Insert {`);
    for (const c of t.cols) if (!isGen(c)) out.push(`  ${c.name}${c.def || c.null ? "?" : ""}: ${tsOf(m, t, c)};`);
    out.push("}");
    out.push(`export interface ${t.name}_Update {`);
    for (const c of t.cols) if (!isGen(c) && !isPk(c)) out.push(`  ${c.name}?: ${tsOf(m, t, c)};`);
    out.push("}");
  }
  const reg = (name: string, f: (t: TableM) => string) => { out.push(`export interface ${name} {`); for (const t of ts) out.push(`  ${t.name}: ${f(t)};`); out.push("}") };
  reg("TableRows", (t) => `${t.name}_Row`); reg("TableInserts", (t) => `${t.name}_Insert`); reg("TableUpdates", (t) => `${t.name}_Update`);
  reg("ColNames", (t) => t.cols.map((c) => q(c.name)).join(" | "));
  reg("QColNames", (t) => t.cols.map((c) => q(`${t.name}.${c.name}`)).join(" | "));
  out.push("export interface QCols {");
  for (const t of ts) for (const c of t.cols) out.push(`  ${q(`${t.name}.${c.name}`)}: ${tsOf(m, t, c)};`);
  out.push("}");
  const adjStr = (t: TableM) => { const s = [...adj.get(t.name)!]; return s.length ? s.map(q).join(" | ") : "never" };
  if (FEATURES[f].qops) {
    out.push("export interface QOps {");
    for (const t of ts) for (const c of t.cols) { const o = opClass(t, c, m); const alias = (o.like ? "Str" : o.ordered ? "Ord" : "Eq") + (o.nullable ? "N" : ""); out.push(`  ${q(`${t.name}.${c.name}`)}: ${alias}<${c.kind.k === "json" ? "NonNullable<JsonValue>" : tsOf(m, t, c, true)}>;`) }
    out.push("}");
  }
  out.push("export interface Adj {"); for (const t of ts) if (adj.get(t.name)!.size) out.push(`  ${t.name}: ${adjStr(t)};`); out.push("}");
  // legal ON pairs: a column of an adjacent table whose value type, null removed, is the same
  const key = (t: TableM, c: ColM) => tsOf(m, t, c, true);
  const byKey = new Map<string, Map<string, string[]>>();
  for (const t of ts) { const k = new Map<string, string[]>(); for (const c of t.cols) { const kk = key(t, c); (k.get(kk) ?? k.set(kk, []).get(kk)!).push(`${t.name}.${c.name}`) } byKey.set(t.name, k) }
  out.push("export interface Pairs {");
  for (const t of ts) for (const c of t.cols) {
    const partners: string[] = []; for (const y of adj.get(t.name)!) partners.push(...(byKey.get(y)!.get(key(t, c)) ?? []));
    if (partners.length) out.push(`  ${q(`${t.name}.${c.name}`)}: ${partners.map(q).join(" | ")};`);
  }
  out.push("}");
  if (FEATURES[f].opregs) {
    // Formulation C: one value registry per operator group, flat by qualified column (select) and nested by table (update); a column that
    // does not allow the group is absent. QNN: non-null value (= <> in), QOrd: ordering operators, QLike: like, QNull: is null.
    const groups: [string, (o: ReturnType<typeof opClass>) => boolean, (t: TableM, c: ColM) => string][] = [
      ["NN", () => true, (t, c) => (c.kind.k === "json" ? "NonNullable<JsonValue>" : tsOf(m, t, c, true))],
      ["Ord", (o) => o.ordered, (t, c) => tsOf(m, t, c, true)],
      ["Like", (o) => o.like, () => "string"],
      ["Null", (o) => o.nullable, () => "null"],
    ];
    for (const [g, ok, val] of groups) {
      out.push(`export interface Q${g} {`);
      for (const t of ts) for (const c of t.cols) if (ok(opClass(t, c, m))) out.push(`  ${q(`${t.name}.${c.name}`)}: ${val(t, c)};`);
      out.push("}", `export interface T${g} {`);
      for (const t of ts) { const cs = t.cols.filter((c) => ok(opClass(t, c, m))); if (cs.length) out.push(`  ${t.name}: { ${cs.map((c) => `${c.name}: ${val(t, c)}`).join("; ")} };`); else out.push(`  ${t.name}: {};`) }
      out.push("}");
    }
  }
  if (FEATURES[f].on) {
    // Formulation B and later: the legal ON partners by (left column, joined table), and the columns that have any partner, per table.
    out.push("export interface On {");
    const joinCols = new Map<string, string[]>();
    for (const t of ts) for (const c of t.cols) {
      const per: string[] = [];
      for (const y of adj.get(t.name)!) { const partners = byKey.get(y)!.get(key(t, c)); if (partners?.length) per.push(`${q(y)}: ${partners.map(q).join(" | ")}`) }
      if (per.length) { out.push(`  ${q(`${t.name}.${c.name}`)}: { ${per.join("; ")} };`); (joinCols.get(t.name) ?? joinCols.set(t.name, []).get(t.name)!).push(q(`${t.name}.${c.name}`)) }
    }
    out.push("}", "export interface QJoinNames {");
    for (const t of ts) if (joinCols.has(t.name)) out.push(`  ${t.name}: ${joinCols.get(t.name)!.join(" | ")};`);
    out.push("}");
  }
  out.push("");
  return out.join("\n");
}

export const render = (f: Formulation, size: number) => { const ts = buildModel(size); return { ts, text: renderGenerated(ts, f) } };
if (import.meta.main) { const { ts, text } = render(process.argv[2] as Formulation, Number(process.argv[3])); console.log(JSON.stringify(stats(ts)), text.length); }
