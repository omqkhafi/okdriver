// Planted faults: each edits the program text of one variant so that a type collapses (to any) or turns wrong, and must be
// caught by tests.ts. The edits are exact-string patches and fail loudly if the text they patch is not there.
import type { Plant, Variant } from "./lib.ts";

const sub = (files: Record<string, string>, file: string, find: string, repl: string) => {
  if (!files[file]!.includes(find)) throw new Error(`plant: ${JSON.stringify(find)} not found in ${file}`);
  files[file] = files[file]!.replace(find, repl);
};
/** Replace the value type of every column line of one table, in either variant's schema text. */
function anyTable(files: Record<string, string>, v: Variant, table: string) {
  const s = files["schema.ts"]!;
  if (v === "inferred") {
    const a = s.indexOf(`  ${table}: {`); const b = s.indexOf("\n  };", a); if (a < 0) throw new Error("table not found");
    files["schema.ts"] = s.slice(0, a) + s.slice(a, b).replace(/: C<[^;]*>;/g, ": C<any>;") + s.slice(b);
  } else {
    const re = new RegExp(`(export interface ${table}_(?:Row|Insert|Update) \\{[^}]*\\})|(^  "${table}\\.[a-z_0-9]+": )[^;]*;`, "gm");
    files["schema.ts"] = s.replace(re, (m, iface, qcol) => (iface ? iface.replace(/(: )[^;]*;/g, "$1any;") : `${qcol}any;`));
  }
}
export const PLANTS: Plant[] = [
  { name: "rows-any", note: "rows() returns any[]", apply: (f) => sub(f, "builders.ts", "rows(): Promise<Array<Row<Tabs, Left, Sel>>>;", "rows(): Promise<any[]>;") },
  { name: "where-value-any", note: "select where() takes any as value", apply: (f) => sub(f, "builders.ts", "where<C extends ScopeCol<Tabs>, O extends Op>(col: C, op: O, value: OpValue<ColValue<C>, O>)", "where<C extends ScopeCol<Tabs>, O extends Op>(col: C, op: O, value: any)") },
  { name: "where-returns-any", note: "select where() returns any, so the rest of the chain is any", apply: (f) => sub(f, "builders.ts", "value: OpValue<ColValue<C>, O>): Select<Tabs, Left, Sel>;\n  orderBy", "value: OpValue<ColValue<C>, O>): any;\n  orderBy") },
  { name: "insert-any", note: "insert values() takes any", apply: (f) => sub(f, "builders.ts", "values(row: InsertOf<T>)", "values(row: any)") },
  { name: "update-any", note: "update set() takes any", apply: (f) => sub(f, "builders.ts", "set(row: UpdateOf<T>)", "set(row: any)") },
  { name: "join-any-table", note: "join() accepts any string as table and columns", apply: (f) => sub(f, "builders.ts", "join<J extends Exclude<JoinTargets<Tabs>, Tabs>, L extends ScopeCol<Tabs>>(table: J, left: L, right: JoinOnRight<J, L>): Select<Tabs | J, Left, Sel>;", "join<J extends string, L extends string>(table: J, left: L, right: string): Select<Tabs | J, Left, Sel>;") },
  { name: "leftjoin-not-null", note: "left join forgets that its columns can be null (wrong, not any)", apply: (f) => sub(f, "builders.ts", "Select<Tabs | J, Left | J, Sel>;", "Select<Tabs | J, Left, Sel>;") },
  { name: "nullable-dropped", note: "nullable columns lose | null in a select row (wrong, not any)", apply: (f) => sub(f, "builders.ts", "? ColValue<Q> | null : ColValue<Q>;", "? ColValue<Q> | null : NonNullable<ColValue<Q>>;") },
  { name: "json-any", note: "generator maps json columns to any", apply: (f) => { const [head, ...rest] = f["schema.ts"]!.split("\n"); f["schema.ts"] = [head, ...rest.join("\n").replace(/\bJsonValue\b/g, "any").split("\n")].join("\n") } },
  { name: "wide-tail-any", note: "generator types columns f30 to f33 of the 36-column table as any", apply: (f, v) => {
    if (v === "inferred") f["schema.ts"] = f["schema.ts"]!.replace(/^(\s+f3\d_[a-z]+: C<)[^;]*>;/gm, "$1any>;");
    else f["schema.ts"] = f["schema.ts"]!.replace(/^(  "ledger_entries\.f3\d_[a-z]+": )[^;]*;/gm, "$1any;");
  } },
  { name: "tail-table-any", note: "generator types every column of table 499 (webhook_deliveries) as any", apply: (f, v) => anyTable(f, v, "webhook_deliveries") },
];
/** Not a fault of the API: the assertions are weakened to mutual assignability. Shows why Equal is strict. */
export const WEAK: Plant = { name: "weak-assertions", note: "Equal replaced by mutual assignability", apply: (f) => {
  f["tests.ts"] = f["tests.ts"]!.replace(/Equal</g, "Loose<").replace('import type { Equal,', 'import type { Equal as _E,') + "\nexport type Loose<X, Y> = [X] extends [Y] ? ([Y] extends [X] ? true : false) : false;\n";
} };
export const combine = (a: Plant, b: Plant): Plant => ({ name: `${a.name}+${b.name}`, note: `${a.note}; ${b.note}`, apply: (f, v) => { a.apply(f, v); b.apply(f, v) } });
