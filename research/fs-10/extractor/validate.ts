// Checks extracted shapes against a schema snapshot: the placeholder form and count for every engine, and table and
// column names for PostgreSQL (parsed with libpg-query, PostgreSQL 18 grammar). It reports only what it can prove:
// a source whose columns it does not know (a function, a catalog, SELECT * over such a source) accepts any column.
import { loadModule, parseSync } from "libpg-query";
import type { Conds, Engine, Query, Seg, Variant } from "./extract.ts";

export interface Snapshot { tables: Record<string, Record<string, unknown>> }
export interface Finding { code: "syntax" | "unknown-table" | "unknown-column" | "placeholder"; name: string }
export interface Report extends Finding {
  fn: string;
  file: string;
  line: number;
  /** error: the finding follows from one branch or from none. note: only some combination of branches shows it. */
  level: "error" | "note";
}

export const ready = loadModule();

/** The text of a shape, with every repeated part written `arity` times. */
export function renderShape(segs: readonly Seg[], engine: Engine, arity: number): { text: string; params: number } {
  let params = 0;
  const walk = (list: readonly Seg[]): string =>
    list.map((s) => (s.k === "text" ? s.s : s.k === "param" ? (params++, engine === "postgres" ? `$${params}` : "?") : Array.from({ length: arity }, () => walk(s.body)).join(s.sep))).join("");
  const text = walk(segs);
  return { text, params };
}

/** Placeholders in the SQL itself: the ones inside strings, identifiers and comments do not count. */
export function countPlaceholders(text: string, engine: Engine): number {
  const mysql = engine === "mysql" || engine === "mariadb";
  const quoted = mysql ? /'(?:\\.|''|[^'\\])*'|"(?:\\.|""|[^"\\])*"|`(?:``|[^`])*`/ : /[eE]'(?:\\.|''|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"/;
  const comment = mysql ? /--(?=\s|$)[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\// : /--[^\n]*|\/\*[\s\S]*?\*\//;
  const dollar = engine === "postgres" ? /(?<![\w$])\$(?<tag>[A-Za-z_]\w*)?\$[\s\S]*?\$\k<tag>\$/ : /(?!)/;
  const mark = engine === "postgres" ? /(?<![\w$])\$\d+/ : /\?/;
  const scan = new RegExp(`${quoted.source}|${comment.source}|${dollar.source}|(?<mark>${mark.source})`, "g");
  let n = 0;
  for (const m of text.matchAll(scan)) if (m.groups?.["mark"]) n++;
  return n;
}

const SYSTEM = new Set(["ctid", "xmin", "xmax", "cmin", "cmax", "tableoid"]);
type Columns = Set<string> | null;
interface Source { name: string; schema: string | undefined; columns: Columns }
interface Scope { sources: Source[]; ctes: Map<string, Columns>; outputs: Set<string>; parent: Scope | undefined }
type Node = any;

function checkNames(statement: Node, snapshot: Snapshot, found: Finding[]): void {
  const report = (code: Finding["code"], name: string) => {
    if (!found.some((f) => f.code === code && f.name === name)) found.push({ code, name });
  };
  const child = (parent: Scope | undefined, ctes?: Map<string, Columns>): Scope => ({ sources: [], ctes: new Map(ctes ?? parent?.ctes), outputs: new Set(), parent });
  const names = (list: Node[] | undefined): string[] => (list ?? []).map((n) => n.String?.sval ?? "");

  const table = (range: Node, scope: Scope): Source => {
    const { schemaname, relname, alias } = range;
    const name = alias?.aliasname ?? relname;
    let columns: Columns;
    if (!schemaname && scope.ctes.has(relname)) columns = scope.ctes.get(relname)!;
    else if (schemaname === "pg_catalog" || schemaname === "information_schema" || relname.startsWith("pg_")) columns = null;
    else {
      const known = snapshot.tables[`${schemaname ?? "public"}.${relname}`];
      if (!known) report("unknown-table", schemaname ? `${schemaname}.${relname}` : relname);
      columns = known ? new Set(Object.keys(known)) : null;
    }
    return { name, schema: alias ? undefined : (schemaname ?? "public"), columns: alias?.colnames ? null : columns };
  };

  const column = (ref: Node, scope: Scope) => {
    const fields: Node[] = ref.fields;
    const star = "A_Star" in fields.at(-1);
    const parts = names(star ? fields.slice(0, -1) : fields);
    if (parts.length === 0) return;
    if (parts.length === 1 && !star) {
      const [name] = parts as [string];
      if (SYSTEM.has(name)) return;
      for (let s: Scope | undefined = scope; s; s = s.parent) {
        if (s.outputs.has(name) || s.sources.some((x) => x.columns === null || x.columns.has(name) || x.name === name)) return;
      }
      return report("unknown-column", name);
    }
    const col = star ? undefined : parts.pop()!;
    const qualifier = parts.pop()!;
    const schema = parts.pop();
    for (let s: Scope | undefined = scope; s; s = s.parent) {
      const hit = s.sources.find((x) => x.name === qualifier && (!schema || x.schema === schema));
      if (hit) {
        if (col && hit.columns && !hit.columns.has(col) && !SYSTEM.has(col)) report("unknown-column", `${qualifier}.${col}`);
        return;
      }
    }
    report("unknown-table", qualifier);
  };

  const visit = (node: Node, scope: Scope): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach((n) => visit(n, scope));
    for (const [key, value] of Object.entries(node) as [string, Node][]) {
      if (key === "ColumnRef") column(value, scope);
      else if (key === "SelectStmt") select(value, child(scope));
      else if (key === "InsertStmt") insert(value, child(scope));
      else if (key === "UpdateStmt") change(value, child(scope), value.fromClause);
      else if (key === "DeleteStmt") change(value, child(scope), value.usingClause);
      else if (key === "MergeStmt") continue; // Its two relations have their own scoping rules: names are not checked.
      else visit(value, scope);
    }
  };

  const withClause = (clause: Node, scope: Scope) => {
    for (const item of clause?.ctes ?? []) {
      const cte = item.CommonTableExpr;
      const declared = cte.aliascolnames ? new Set(names(cte.aliascolnames)) : undefined;
      if (clause.recursive) scope.ctes.set(cte.ctename, declared ?? null);
      const inner = child(scope.parent, scope.ctes);
      const [kind, body] = Object.entries(cte.ctequery)[0] as [string, Node];
      let outputs: Columns = null;
      if (kind === "SelectStmt") outputs = select(body, inner);
      else if (kind === "InsertStmt") outputs = insert(body, inner);
      else if (kind === "UpdateStmt") outputs = change(body, inner, body.fromClause);
      else if (kind === "DeleteStmt") outputs = change(body, inner, body.usingClause);
      scope.ctes.set(cte.ctename, declared ?? outputs);
    }
  };

  const from = (item: Node, scope: Scope): void => {
    if (item.RangeVar) scope.sources.push(table(item.RangeVar, scope));
    else if (item.RangeSubselect) {
      const { lateral, subquery, alias } = item.RangeSubselect;
      const outer = lateral ? scope : { sources: [], ctes: scope.ctes, outputs: new Set<string>(), parent: scope.parent };
      const outputs = select(subquery.SelectStmt, child(outer, scope.ctes));
      scope.sources.push({ name: alias?.aliasname ?? "", schema: undefined, columns: alias?.colnames ? null : outputs });
    } else if (item.JoinExpr) {
      const join = item.JoinExpr;
      from(join.larg, scope);
      from(join.rarg, scope);
      visit(join.quals, scope);
      if (join.alias) scope.sources.push({ name: join.alias.aliasname, schema: undefined, columns: null });
    } else {
      // A function or another row source: its columns are not known here.
      visit(item, scope);
      const alias = Object.values(item)[0] as Node;
      scope.sources.push({ name: alias?.alias?.aliasname ?? alias?.funcname?.at(-1)?.String?.sval ?? "", schema: undefined, columns: null });
    }
  };

  const outputsOf = (targets: Node[] | undefined, scope: Scope): Columns => {
    const out = new Set<string>();
    for (const { ResTarget } of targets ?? []) {
      const ref = ResTarget.val?.ColumnRef;
      if (ref && "A_Star" in ref.fields.at(-1)) {
        const qualifier = ref.fields.length > 1 ? ref.fields.at(-2).String.sval : undefined;
        for (const s of scope.sources.filter((x) => !qualifier || x.name === qualifier)) {
          if (!s.columns) return null;
          for (const c of s.columns) out.add(c);
        }
        continue;
      }
      const name = ResTarget.name ?? (ref ? ref.fields.at(-1).String.sval : ResTarget.val?.FuncCall?.funcname.at(-1).String.sval);
      if (name) out.add(name);
    }
    return out;
  };

  const select = (stmt: Node, scope: Scope): Columns => {
    withClause(stmt.withClause, scope);
    if (stmt.op && stmt.op !== "SETOP_NONE") {
      const left = select(stmt.larg, child(scope));
      select(stmt.rarg, child(scope));
      for (const n of left ?? []) scope.outputs.add(n);
      visit([stmt.sortClause, stmt.limitCount, stmt.limitOffset], scope);
      return left;
    }
    for (const item of stmt.fromClause ?? []) from(item, scope);
    visit([stmt.valuesLists, stmt.targetList, stmt.whereClause, stmt.havingClause, stmt.windowClause, stmt.limitCount, stmt.limitOffset], scope);
    for (const locked of stmt.lockingClause ?? []) {
      for (const { RangeVar } of locked.LockingClause.lockedRels ?? []) if (!scope.sources.some((s) => s.name === RangeVar.relname)) report("unknown-table", RangeVar.relname);
    }
    const outputs = stmt.valuesLists ? null : outputsOf(stmt.targetList, scope);
    // Output names are visible to ORDER BY, GROUP BY and DISTINCT ON, not to WHERE.
    for (const n of outputs ?? []) scope.outputs.add(n);
    visit([stmt.groupClause, stmt.sortClause, stmt.distinctClause], scope);
    return outputs;
  };

  const targetColumns = (list: Node[] | undefined, target: Source) => {
    for (const { ResTarget, IndexElem } of list ?? []) {
      const name = ResTarget?.name ?? IndexElem?.name;
      if (name && target.columns && !target.columns.has(name) && !SYSTEM.has(name)) report("unknown-column", `${target.name}.${name}`);
    }
  };
  const returning = (stmt: Node, scope: Scope): Columns => {
    const list = stmt.returningClause?.exprs ?? stmt.returningList;
    // PostgreSQL 18 adds `old` and `new` to RETURNING.
    const target = scope.sources[0]!;
    const inner = child(scope);
    for (const name of ["old", "new"]) inner.sources.push({ name, schema: undefined, columns: target.columns });
    visit(list, inner);
    return outputsOf(list, scope);
  };

  const insert = (stmt: Node, scope: Scope): Columns => {
    withClause(stmt.withClause, scope);
    const target = table(stmt.relation, scope);
    targetColumns(stmt.cols, target);
    // The source rows cannot see the target table.
    if (stmt.selectStmt) select(stmt.selectStmt.SelectStmt, child(scope));
    scope.sources.push(target);
    const conflict = stmt.onConflictClause;
    if (conflict) {
      targetColumns(conflict.infer?.indexElems, target);
      visit(conflict.infer?.whereClause, scope);
      targetColumns(conflict.targetList, target);
      // `excluded` is visible in SET and WHERE only.
      scope.sources.push({ name: "excluded", schema: undefined, columns: target.columns });
      for (const { ResTarget } of conflict.targetList ?? []) visit(ResTarget.val, scope);
      visit(conflict.whereClause, scope);
      scope.sources.pop();
    }
    return returning(stmt, scope);
  };

  const change = (stmt: Node, scope: Scope, extra: Node[] | undefined): Columns => {
    withClause(stmt.withClause, scope);
    const target = table(stmt.relation, scope);
    scope.sources.push(target);
    for (const item of extra ?? []) from(item, scope);
    targetColumns(stmt.targetList, target);
    for (const { ResTarget } of stmt.targetList ?? []) visit(ResTarget.val, scope);
    visit(stmt.whereClause, scope);
    return returning(stmt, scope);
  };

  visit(statement, child(undefined));
}

export function findings(segs: readonly Seg[], engine: Engine, snapshot: Snapshot): Finding[] {
  const found: Finding[] = [];
  const repeats = segs.some((s) => s.k === "repeat");
  for (const arity of repeats ? [1, 2] : [1]) {
    const { text, params } = renderShape(segs, engine, arity);
    const marks = countPlaceholders(text, engine);
    if (marks !== params && !found.some((f) => f.code === "placeholder")) found.push({ code: "placeholder", name: `${marks} in the text, ${params} bound` });
    if (engine !== "postgres") continue;
    let parsed: Node;
    try {
      parsed = parseSync(text);
    } catch (error) {
      if (!found.some((f) => f.code === "syntax")) found.push({ code: "syntax", name: (error as Error).message });
      continue;
    }
    for (const s of parsed.stmts ?? []) checkNames(s.stmt, snapshot, found);
  }
  return found;
}

/**
 * Whether a finding is certain. Conditions written differently can still be tied at run time, so a combination of
 * branches may be impossible. A finding is an error when every variant has it, or every variant of one branch has it.
 */
function certain(variants: Variant[], has: boolean[]): boolean {
  if (has.every(Boolean)) return true;
  const branches = new Map<string, [string, string]>();
  for (const v of variants) for (const [k, val] of v.conds as Conds) branches.set(`${k}\u0000${val}`, [k, val]);
  return [...branches.values()].some(([k, val]) => variants.every((v, i) => v.conds.get(k) !== val || has[i]));
}

export function validate(queries: readonly Query[], snapshot: Snapshot, memo = true): Report[] {
  const reports: Report[] = [];
  const cache = new Map<string, Finding[]>();
  for (const q of queries) {
    if (!q.variants) continue;
    const perVariant = q.variants.map((v) => {
      const key = q.engine + JSON.stringify(v.segs);
      let hit = cache.get(key);
      if (!hit || !memo) cache.set(key, (hit = findings(v.segs, q.engine, snapshot)));
      return hit;
    });
    const all = new Map(perVariant.flat().map((f) => [`${f.code}:${f.name}`, f]));
    for (const [id, f] of all) {
      const has = perVariant.map((list) => list.some((x) => `${x.code}:${x.name}` === id));
      reports.push({ ...f, fn: q.fn, file: q.file, line: q.line, level: certain(q.variants, has) ? "error" : "note" });
    }
  }
  return reports;
}
