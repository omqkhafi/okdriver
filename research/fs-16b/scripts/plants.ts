// Planted faults: each edits the program text of one formulation so that a type collapses (to any) or turns wrong, and must be
// caught by tests.ts. The edits fail loudly if the text they patch is not there.
// Changed from FS-16: patches are regexes over the lines of the select interface, so that the same eleven faults apply to the
// builders of A, B and C (whose where() and join() are written differently); two schema patches skip registry entries that are object types.
import type { Formulation, Plant } from "./lib.ts";

const sub = (files: Record<string, string>, file: string, find: string, repl: string) => {
  if (!files[file]!.includes(find)) throw new Error(`plant: ${JSON.stringify(find)} not found in ${file}`);
  files[file] = files[file]!.replace(find, repl);
};
/** Replace every match of a regex; fails if there is none. */
const subRe = (files: Record<string, string>, file: string, re: RegExp, repl: string | ((...a: string[]) => string), min = 1) => {
  let n = 0; files[file] = files[file]!.replace(re, (...a: any[]) => { n++; return typeof repl === "function" ? repl(...a) : repl });
  if (n < min) throw new Error(`plant: ${re} matched ${n} times in ${file}, ${min} needed`);
};
/** Replace the value type of every column of one table in the registries of the schema that hold a plain type (not an object type). */
function anyTable(files: Record<string, string>, table: string) {
  const s = files["schema.ts"]!;
  const re = new RegExp(`(export interface ${table}_(?:Row|Insert|Update) \\{[^}]*\\})|(^  "${table}\\.[a-z_0-9]+": )(?!\\{)[^;]*;`, "gm");
  files["schema.ts"] = s.replace(re, (m, iface, qcol) => (iface ? iface.replace(/(: )[^;]*;/g, "$1any;") : `${qcol}any;`));
}
const WHERE_SELECT = /^  where<.*\): Select<Tabs, Left, Sel>;$/gm;
export const PLANTS: Plant[] = [
  { name: "rows-any", note: "rows() returns any[]", apply: (f) => sub(f, "builders.ts", "rows(): Promise<Array<Row<Tabs, Left, Sel>>>;", "rows(): Promise<any[]>;") },
  { name: "where-value-any", note: "select where() takes any as value", apply: (f) => subRe(f, "builders.ts", WHERE_SELECT, (l) => l.replace(/value: .*\): Select/, "value: any): Select")) },
  { name: "where-returns-any", note: "select where() returns any, so the rest of the chain is any", apply: (f) => subRe(f, "builders.ts", WHERE_SELECT, (l) => l.replace(/\): Select<Tabs, Left, Sel>;$/, "): any;")) },
  { name: "insert-any", note: "insert values() takes any", apply: (f) => subRe(f, "builders.ts", /values\(row: [^)]*\)/, "values(row: any)") },
  { name: "update-any", note: "update set() takes any", apply: (f) => subRe(f, "builders.ts", /set\(row: [^)]*\)/, "set(row: any)") },
  { name: "join-any-table", note: "join() accepts any string as table and columns", apply: (f) => subRe(f, "builders.ts", /^  join<.*$/m, "  join<J extends string, L extends string>(table: J, left: L, right: string): Select<Tabs | J, Left, Sel>;") },
  { name: "leftjoin-not-null", note: "left join forgets that its columns can be null (wrong, not any)", apply: (f) => sub(f, "builders.ts", "Select<Tabs | J, Left | J, Sel>;", "Select<Tabs | J, Left, Sel>;") },
  { name: "nullable-dropped", note: "nullable columns lose | null in a select row (wrong, not any)", apply: (f) => sub(f, "builders.ts", "? ColValue<Q> | null : ColValue<Q>;", "? ColValue<Q> | null : NonNullable<ColValue<Q>>;") },
  { name: "json-any", note: "generator maps json columns to any", apply: (f) => { const [head, ...rest] = f["schema.ts"]!.split("\n"); f["schema.ts"] = [head, ...rest.join("\n").replace(/\bJsonValue\b/g, "any").split("\n")].join("\n") } },
  { name: "wide-tail-any", note: "generator types columns f30 to f33 of the 36-column table as any", apply: (f) => subRe(f, "schema.ts", /^(  "ledger_entries\.f3\d_[a-z]+": )(?!\{)[^;]*;/gm, "$1any;", 4) },
  { name: "tail-table-any", note: "generator types every column of table 499 (webhook_deliveries) as any", apply: (f) => anyTable(f, "webhook_deliveries") },
];
/** Not a fault of the API: the assertions are weakened to mutual assignability. Shows why Equal is strict. */
export const WEAK: Plant = { name: "weak-assertions", note: "Equal replaced by mutual assignability", apply: (f) => {
  f["tests.ts"] = f["tests.ts"]!.replace(/Equal</g, "Loose<").replace('import type { Equal,', 'import type { Equal as _E,') + "\nexport type Loose<X, Y> = [X] extends [Y] ? ([Y] extends [X] ? true : false) : false;\n";
} };
export const combine = (a: Plant, b: Plant): Plant => ({ name: `${a.name}+${b.name}`, note: `${a.note}; ${b.note}`, apply: (f, v: Formulation) => { a.apply(f, v); b.apply(f, v) } });
