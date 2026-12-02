// Renders schema.ts for one variant. "inferred": a descriptor type per table, everything else is computed by api/layer-inferred.ts.
// "generated": per-table row, insert and update interfaces plus lookup registries, read by api/layer-generated.ts.
import { buildModel, flagsOf, pkType, tsOf, type ColM, type TableM } from "./model.ts";

export interface Stats { tables: number; columns: number; foreignKeys: number }
export function stats(ts: TableM[]): Stats { return { tables: ts.length, columns: ts.reduce((a, t) => a + t.cols.length, 0), foreignKeys: ts.reduce((a, t) => a + t.cols.filter((c) => c.kind.k === "fk").length, 0) } }
const q = (s: string) => JSON.stringify(s);
const HEAD = `import type { Column as C, Id, Uuid, JsonValue } from "./common";\n`;

export function adjacency(ts: TableM[]) {
  const adj = new Map<string, Set<string>>(ts.map((t) => [t.name, new Set<string>()]));
  for (const t of ts) for (const c of t.cols) if (c.kind.k === "fk") { adj.get(t.name)!.add(c.kind.to); adj.get(c.kind.to)!.add(t.name) }
  return adj;
}

export function renderInferred(ts: TableM[]): string {
  const m = new Map(ts.map((t) => [t.name, t]));
  const out = [HEAD, "export interface Schema {"];
  for (const t of ts) {
    out.push(`  ${t.name}: {`, "    columns: {");
    for (const c of t.cols) { const f = flagsOf(c).map(q).join(" | "); out.push(`      ${c.name}: C<${tsOf(m, t, c)}${f ? `, ${f}` : ""}>;`) }
    out.push("    };");
    const fks = t.cols.filter((c) => c.kind.k === "fk").map((c) => `${c.name}: ${q((c.kind as { to: string }).to)}`);
    out.push(`    fks: { ${fks.join("; ")} };`, "  };");
  }
  out.push("}", "");
  return out.join("\n");
}

export function renderGenerated(ts: TableM[]): string {
  const m = new Map(ts.map((t) => [t.name, t]));
  const adj = adjacency(ts);
  const out = [HEAD];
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
  out.push("}", "");
  return out.join("\n");
}

export const render = (variant: "inferred" | "generated", size: number) => { const ts = buildModel(size); return { ts, text: variant === "inferred" ? renderInferred(ts) : renderGenerated(ts) } };
if (import.meta.main) { const { ts, text } = render(process.argv[2] as any, Number(process.argv[3])); console.log(JSON.stringify(stats(ts)), text.length); }
