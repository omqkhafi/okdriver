// Static extractor for the toy tag. It parses with oxc-parser (ESTree, no TypeScript compiler API), resolves names
// lexically and across relative imports, and evaluates every run(...) argument to a finite set of SQL shapes.
// Anything it cannot prove finite and exact is refused with a reason. Nothing here executes the source.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseSync } from "oxc-parser";

export type Engine = "postgres" | "mysql" | "mariadb" | "sqlite";
export type Seg = { k: "text"; s: string } | { k: "param" } | { k: "repeat"; body: Seg[]; sep: string };
export type Conds = ReadonlyMap<string, string>;
export interface Variant { segs: Seg[]; conds: Conds }
export interface Query {
  file: string;
  fn: string;
  line: number;
  engine: Engine;
  variants?: Variant[];
  refused?: string;
}
export interface Extraction { queries: Query[]; diagnostics: string[] }
/** marked: the toy API. The two unmarked modes model an API where `${x}` may be SQL or a value. */
export type Mode = "marked" | "unmarked-optimistic" | "unmarked-strict";

const MAX_VARIANTS = 256;
const MAX_DEPTH = 40;

type Node = any;
interface Binding {
  id: number;
  name: string;
  kind: "const" | "let" | "var" | "param" | "function" | "import" | "other";
  init?: Node;
  module: Module;
  source?: string;
  imported?: string;
  assigned: boolean;
  annotation?: Node;
  /** Read in some way other than a member read, a join or a map, so it can be changed through another name. */
  escaped?: boolean;
  /** The function whose body declares it. */
  owner?: Node;
}
interface Module {
  path: string;
  code: string;
  program: Node;
  refs: Map<Node, Binding>;
  exports: Map<string, { binding?: Binding | undefined; from?: string; name?: string }>;
  top: Map<string, Binding>;
  /** Per function node, the binding of each plain parameter (undefined for a destructured or defaulted one). */
  params: Map<Node, (Binding | undefined)[]>;
}
/** Arguments of an inlined fragment function, by parameter binding. */
type Env = ReadonlyMap<Binding, { node: Node; env: Env; module: Module } | "opaque">;

class Refuse extends Error {}
const refuse = (why: string): never => {
  throw new Refuse(why);
};

let nextBinding = 0;

function analyse(path: string, code: string): Module {
  const parsed = parseSync(path, code);
  if (parsed.errors.length > 0) throw new Error(`${path}: ${parsed.errors[0]!.message}`);
  const module: Module = { path, code, program: parsed.program, refs: new Map(), exports: new Map(), top: new Map(), params: new Map() };
  type Scope = { names: Map<string, Binding>; parent?: Scope; owner?: Node };
  const harmless = new Set<Node>();
  const writes: { scope: Scope; name: string }[] = [];
  const reads: { scope: Scope; node: Node }[] = [];

  const declare = (scope: Scope, pattern: Node, kind: Binding["kind"], init?: Node, extra?: Partial<Binding>) => {
    if (!pattern) return;
    if (pattern.type === "Identifier") {
      const binding: Binding = { id: nextBinding++, name: pattern.name, kind, init, module, assigned: false, annotation: pattern.typeAnnotation?.typeAnnotation, owner: scope.owner, ...extra };
      scope.names.set(pattern.name, binding);
      return;
    }
    // Destructured names are bound but never resolved through.
    const inner = pattern.type === "ObjectPattern" ? pattern.properties.map((p: Node) => p.value ?? p.argument)
      : pattern.type === "ArrayPattern" ? pattern.elements
      : pattern.type === "AssignmentPattern" ? [pattern.left]
      : pattern.type === "RestElement" ? [pattern.argument]
      : pattern.type === "TSParameterProperty" ? [pattern.parameter] : [];
    for (const p of inner) declare(scope, p, kind === "const" ? "other" : kind);
  };

  const hoist = (scope: Scope, statements: Node[]) => {
    for (let s of statements) {
      const exported = s.type === "ExportNamedDeclaration";
      if (exported) s = s.declaration ?? s;
      if (s.type === "VariableDeclaration") for (const d of s.declarations) declare(scope, d.id, s.kind === "const" ? "const" : s.kind === "let" ? "let" : "var", d.init);
      else if (s.type === "FunctionDeclaration") declare(scope, s.id, "function", s);
      else if (s.type === "ImportDeclaration") for (const sp of s.specifiers) declare(scope, sp.local, "import", undefined, { source: s.source.value, imported: sp.type === "ImportSpecifier" ? (sp.imported.name ?? sp.imported.value) : "*" });
      else if (s.type === "ClassDeclaration" || s.type === "TSEnumDeclaration") declare(scope, s.id, "other");
    }
  };

  const walk = (node: Node, scope: Scope) => {
    if (!node || typeof node.type !== "string") return;
    if (node.type.startsWith("TS") && !["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSModuleDeclaration", "TSModuleBlock"].includes(node.type)) return;
    switch (node.type) {
      case "Identifier":
        reads.push({ scope, node });
        return;
      case "Program":
        hoist(scope, node.body);
        for (const s of node.body) walk(s, scope);
        return;
      case "BlockStatement": {
        const inner: Scope = { names: new Map(), parent: scope, owner: scope.owner };
        hoist(inner, node.body);
        for (const s of node.body) walk(s, inner);
        return;
      }
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression": {
        const inner: Scope = { names: new Map(), parent: scope, owner: node };
        for (const p of node.params) declare(inner, p, "param");
        module.params.set(node, node.params.map((p: Node) => (p.type === "Identifier" ? inner.names.get(p.name) : undefined)));
        if (node.body.type === "BlockStatement") {
          hoist(inner, node.body.body);
          for (const s of node.body.body) walk(s, inner);
        } else walk(node.body, inner);
        return;
      }
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement": {
        const inner: Scope = { names: new Map(), parent: scope, owner: scope.owner };
        const head = node.init ?? node.left;
        if (head?.type === "VariableDeclaration") for (const d of head.declarations) declare(inner, d.id, "other");
        for (const key of ["init", "left", "right", "test", "update", "body"]) walk(node[key], inner);
        return;
      }
      case "CatchClause": {
        const inner: Scope = { names: new Map(), parent: scope, owner: scope.owner };
        declare(inner, node.param, "other");
        walk(node.body, inner);
        return;
      }
      case "ImportDeclaration":
        return;
      case "VariableDeclaration":
        for (const d of node.declarations) walk(d.init, scope);
        return;
      case "AssignmentExpression":
      case "UpdateExpression": {
        let target = node.left ?? node.argument;
        while (target?.type === "MemberExpression") target = target.object;
        if (target?.type === "Identifier") writes.push({ scope, name: target.name });
        break;
      }
      case "CallExpression": {
        const { callee } = node;
        // X.map(...) and sql.join(X, ...) read X. Any other method call on X may change it.
        if (callee.type === "MemberExpression" && !callee.computed) {
          if (callee.property.name === "join" && node.arguments[0]?.type === "Identifier") harmless.add(node.arguments[0]);
          if (callee.property.name !== "map") {
            let root = callee.object;
            while (root.type === "MemberExpression") root = root.object;
            if (root.type === "Identifier") reads.push({ scope, node: { ...root, unsafe: true, of: root } });
          }
        }
        break;
      }
      case "ExportSpecifier":
        harmless.add(node.local);
        break;
      case "MemberExpression":
        if (node.object.type === "Identifier") harmless.add(node.object);
        walk(node.object, scope);
        if (node.computed) walk(node.property, scope);
        return;
      case "Property":
        if (node.computed) walk(node.key, scope);
        walk(node.value, scope);
        return;
    }
    for (const key in node) {
      if (key === "type") continue;
      const child = node[key];
      if (Array.isArray(child)) for (const c of child) walk(c, scope);
      else if (child && typeof child === "object") walk(child, scope);
    }
  };

  const root: Scope = { names: module.top };
  walk(module.program, root);
  const lookup = (scope: Scope | undefined, name: string): Binding | undefined => (scope ? (scope.names.get(name) ?? lookup(scope.parent, name)) : undefined);
  for (const { scope, node } of reads) {
    const b = lookup(scope, node.name);
    if (!b) continue;
    if (node.unsafe) b.escaped = true;
    else {
      module.refs.set(node, b);
      if (!harmless.has(node)) b.escaped = true;
    }
  }
  for (const { scope, name } of writes) {
    const b = lookup(scope, name);
    if (b) b.assigned = true;
  }
  for (const s of module.program.body) {
    if (s.type !== "ExportNamedDeclaration") continue;
    const d = s.declaration;
    if (d?.type === "VariableDeclaration") for (const x of d.declarations) module.exports.set(x.id.name, { binding: module.top.get(x.id.name) });
    else if (d?.id) module.exports.set(d.id.name, { binding: module.top.get(d.id.name) });
    for (const sp of s.specifiers) {
      const local = sp.local.name ?? sp.local.value;
      const out = sp.exported.name ?? sp.exported.value;
      module.exports.set(out, s.source ? { from: s.source.value, name: local } : { binding: module.top.get(local) });
    }
  }
  return module;
}

export function extract(files: string[], apiDir: string, mode: Mode = "marked"): Extraction {
  const modules = new Map<string, Module>();
  const load = (path: string): Module => {
    let m = modules.get(path);
    if (!m) modules.set(path, (m = analyse(path, readFileSync(path, "utf8"))));
    return m;
  };
  const locate = (from: Module, source: string): string => {
    if (!source.startsWith(".")) return refuse(`import from a package: ${source}`);
    const path = resolve(dirname(from.path), source);
    return existsSync(path) ? path : refuse(`cannot find ${source}`);
  };
  /** The api engine a binding comes from, if it is `name` imported from api/<engine>.ts. */
  const apiEngine = (b: Binding | undefined, name: string): Engine | undefined => {
    if (b?.kind !== "import" || b.imported !== name || !b.source?.startsWith(".")) return undefined;
    const path = resolve(dirname(b.module.path), b.source);
    if (dirname(path) !== resolve(apiDir)) return undefined;
    return /(postgres|mysql|mariadb|sqlite)\.ts$/.exec(path)?.[1] as Engine | undefined;
  };
  const follow = (b: Binding, seen = 0): Binding => {
    if (b.kind !== "import") return b;
    if (seen > MAX_DEPTH) return refuse("import cycle");
    if (b.imported === "*") return refuse("namespace or default import");
    let module = load(locate(b.module, b.source!));
    let name = b.imported!;
    for (let hop = 0; hop < MAX_DEPTH; hop++) {
      const e = module.exports.get(name) ?? refuse(`no export ${name}`);
      if (e.binding) return follow(e.binding, seen + 1);
      module = load(locate(module, e.from!));
      name = e.name!;
    }
    return refuse("import cycle");
  };

  const bindingOf = (node: Node, module: Module): Binding => module.refs.get(node) ?? refuse(`unresolved name ${node.name}`);

  // ---- variant algebra -------------------------------------------------------------------------------------------
  const lit = (s: string): Variant[] => [{ segs: s ? [{ k: "text", s }] : [], conds: new Map() }];
  const param: Variant[] = [{ segs: [{ k: "param" }], conds: new Map() }];
  const merge = (a: Conds, b: Conds): Conds | undefined => {
    const out = new Map(a);
    for (const [k, v] of b) {
      if (out.has(k) && out.get(k) !== v) return undefined;
      out.set(k, v);
    }
    return out;
  };
  const product = (a: Variant[], b: Variant[]): Variant[] => {
    const out: Variant[] = [];
    for (const x of a) for (const y of b) {
      const conds = merge(x.conds, y.conds);
      if (conds) out.push({ segs: [...x.segs, ...y.segs], conds });
      if (out.length > MAX_VARIANTS) refuse(`more than ${MAX_VARIANTS} variants`);
    }
    return out;
  };
  const guard = (vs: Variant[], key: string, value: string): Variant[] =>
    vs.flatMap((v) => {
      const conds = merge(v.conds, new Map([[key, value]]));
      return conds ? [{ segs: v.segs, conds }] : [];
    });

  // ---- expression helpers ----------------------------------------------------------------------------------------
  /** `instance` tells apart two inlinings of one function, whose locals are different values. */
  interface At { module: Module; env: Env; depth: number; instance?: { fn: Node; id: number; up: At["instance"] } | undefined }
  let instances = 0;
  const idOf = (b: Binding, at: At): string => {
    for (let i = at.instance; i; i = i.up) if (i.fn === b.owner) return `#${b.id}.${i.id}`;
    return `#${b.id}`;
  };
  const strip = (node: Node): Node => {
    while (node && ["ParenthesizedExpression", "TSSatisfiesExpression", "TSNonNullExpression"].includes(node.type)) node = node.expression;
    return node;
  };
  /** The literal behind `{...} as const`, `[...] as const` or Object.freeze({...}). */
  const frozen = (node: Node): Node | undefined => {
    node = strip(node);
    if (node?.type === "TSAsExpression" && node.typeAnnotation?.typeName?.name === "const") return strip(node.expression);
    if (node?.type === "CallExpression" && node.callee.type === "MemberExpression" && node.callee.object.name === "Object" && node.callee.property.name === "freeze") return strip(node.arguments[0]);
    return undefined;
  };
  /** Follows names to the expression that defines them. Only never-reassigned consts and functions are followed. */
  const chase = (node: Node, at: At): { node: Node; at: At } => {
    for (let hop = 0; hop < MAX_DEPTH; hop++) {
      node = strip(node);
      if (node.type !== "Identifier") return { node, at };
      let b = bindingOf(node, at.module);
      const arg = at.env.get(b);
      if (arg === "opaque") return refuse(`parameter ${b.name} decides the SQL`);
      if (arg) {
        node = arg.node;
        at = { ...at, env: arg.env, module: arg.module };
        continue;
      }
      if (b.kind === "param") return refuse(`parameter ${b.name} decides the SQL`);
      b = follow(b);
      if (b.kind === "function" && !b.assigned) return { node: b.init, at: { ...at, module: b.module, env: new Map() } };
      if (b.kind !== "const" || !b.init) return refuse(`${b.name} is ${b.kind === "const" ? "destructured" : b.kind}, not a const`);
      if (b.assigned) return refuse(`${b.name} is mutated`);
      if (b.module !== at.module) at = { ...at, module: b.module, env: new Map() };
      const init = strip(b.init);
      if ((init.type === "ArrayExpression" || init.type === "ObjectExpression") && !frozen(init)) return refuse(`${b.name} is a mutable ${init.type === "ArrayExpression" ? "array" : "object"}: write it "as const"`);
      const container = frozen(init)?.type;
      if ((container === "ArrayExpression" || container === "ObjectExpression") && b.escaped) return refuse(`${b.name} is passed around: it can be changed under another name`);
      node = init;
    }
    return refuse("definition chain too long");
  };

  const conditionKey = (test: Node, at: At): { key: string; negated: boolean } | { always: boolean } | undefined => {
    test = strip(test);
    if (test.type === "Literal") return { always: Boolean(test.value) };
    if (test.type === "UnaryExpression" && test.operator === "!") {
      const inner = conditionKey(test.argument, at);
      if (!inner) return undefined;
      return "always" in inner ? { always: !inner.always } : { key: inner.key, negated: !inner.negated };
    }
    // Two conditions are the same only when they are the same pure expression over names nobody writes to.
    const text = (n: Node): string | undefined => {
      n = strip(n);
      if (n.type === "Literal") return n.raw;
      if (n.type === "Identifier") {
        const b = at.module.refs.get(n);
        if (!b) return n.name === "undefined" ? "undefined" : undefined;
        const arg = at.env.get(b);
        if (arg && arg !== "opaque") {
          const outer = conditionKey(arg.node, { ...at, env: arg.env, module: arg.module });
          return outer && "key" in outer && !outer.negated && !b.assigned ? outer.key : undefined;
        }
        return b.assigned || b.kind === "let" || b.kind === "var" ? undefined : idOf(b, at);
      }
      // No member access: a call between two reads can change the object, and tying them would drop a real variant.
      if (n.type === "BinaryExpression" || n.type === "LogicalExpression") {
        const l = text(n.left);
        const r = text(n.right);
        return l && r ? `(${l}${n.operator}${r})` : undefined;
      }
      if (n.type === "UnaryExpression") {
        const a = text(n.argument);
        return a && `${n.operator}(${a})`;
      }
      return undefined;
    };
    const key = text(test);
    return key === undefined ? undefined : { key, negated: false };
  };

  let anonymous = 0;
  const choose = <T>(node: Node, at: At, evaluate: (n: Node, at: At) => T[], tag: (vs: T[], key: string, value: string) => T[]): T[] => {
    const c = conditionKey(node.test, at);
    if (c && "always" in c) return evaluate(c.always ? node.consequent : node.alternate, at);
    const key = c?.key ?? `?${at.module.path}:${node.start}:${anonymous++}`;
    const yes = c?.negated ? "false" : "true";
    return [...tag(evaluate(node.consequent, at), key, yes), ...tag(evaluate(node.alternate, at), key, yes === "true" ? "false" : "true")];
  };

  interface Str { s: string; conds: Conds }
  const guardStr = (vs: Str[], key: string, value: string): Str[] =>
    vs.flatMap((v) => {
      const conds = merge(v.conds, new Map([[key, value]]));
      return conds ? [{ s: v.s, conds }] : [];
    });
  const strings = (input: Node, inAt: At): Str[] => {
    const { node, at } = chase(input, inAt);
    const again = { ...at, depth: at.depth + 1 };
    if (again.depth > MAX_DEPTH) return refuse("recursive definition");
    const join = (a: Str[], b: Str[]) => {
      const out: Str[] = [];
      for (const x of a) for (const y of b) {
        const conds = merge(x.conds, y.conds);
        if (conds) out.push({ s: x.s + y.s, conds });
        if (out.length > MAX_VARIANTS) refuse(`more than ${MAX_VARIANTS} variants`);
      }
      return out;
    };
    if (node.type === "Literal" && typeof node.value === "string") return [{ s: node.value, conds: new Map() }];
    if (node.type === "TemplateLiteral") {
      let out: Str[] = [{ s: node.quasis[0].value.cooked, conds: new Map() }];
      node.expressions.forEach((e: Node, i: number) => {
        out = join(join(out, strings(e, again)), [{ s: node.quasis[i + 1].value.cooked, conds: new Map() }]);
      });
      return out;
    }
    if (node.type === "BinaryExpression" && node.operator === "+") return join(strings(node.left, again), strings(node.right, again));
    if (node.type === "ConditionalExpression") return choose(node, again, strings, guardStr);
    if (node.type === "MemberExpression") return member(node, again, strings, guardStr);
    return refuse(`a string known only at run time (${node.type})`);
  };

  /** TABLE.key, or TABLE[anything] over a frozen literal: the union of its members. */
  const member = <T>(node: Node, at: At, evaluate: (n: Node, at: At) => T[], tag: (vs: T[], key: string, value: string) => T[]): T[] => {
    const object = chase(node.object, at);
    const literal = frozen(object.node) ?? (["ObjectExpression", "ArrayExpression"].includes(object.node.type) && node.object.type === "Identifier" ? object.node : undefined);
    if (!literal) return refuse("member of something that is not a frozen literal");
    const entries: [string, Node][] = literal.type === "ArrayExpression"
      ? literal.elements.map((e: Node, i: number) => [String(i), e])
      : literal.properties.map((p: Node) => (p.type !== "Property" || p.computed || p.kind !== "init" ? refuse("spread or computed key in a lookup table") : [p.key.name ?? String(p.key.value), p.value]));
    const inner = { ...object.at, depth: at.depth };
    const fixed = !node.computed ? node.property.name : strip(node.property).type === "Literal" ? String(strip(node.property).value) : undefined;
    if (fixed !== undefined) {
      const hit = entries.find(([k]) => k === fixed) ?? refuse(`no member ${fixed}`);
      return evaluate(hit[1], inner);
    }
    const c = conditionKey(node.property, at);
    const key = c && "key" in c ? `[${c.key}]` : `?${at.module.path}:${node.start}:${anonymous++}`;
    return entries.flatMap(([k, v]) => tag(evaluate(v, inner), key, k));
  };

  const tagEngine = (node: Node, at: At): Engine | undefined => (node.type === "Identifier" ? apiEngine(at.module.refs.get(node), "sql") : undefined);

  const template = (node: Node, at: At, engine: Engine): Variant[] => {
    const own = tagEngine(node.tag, at);
    if (!own) return refuse("a tag that is not the toy sql");
    if (own !== engine) return refuse(`fragment of ${own} inside a ${engine} query`);
    let out = lit(node.quasi.quasis[0].value.cooked);
    node.quasi.expressions.forEach((e: Node, i: number) => {
      out = product(product(out, slot(e, at, engine)), lit(node.quasi.quasis[i + 1].value.cooked));
    });
    return out;
  };

  const sqlMethod = (node: Node, at: At): string | undefined =>
    node.type === "CallExpression" && node.callee.type === "MemberExpression" && !node.callee.computed && tagEngine(node.callee.object, at) ? node.callee.property.name : undefined;

  const slot = (input: Node, at: At, engine: Engine): Variant[] => {
    let node = strip(input);
    if (sqlMethod(node, at) === "use") {
      if (mode === "marked") return fragment(node.arguments[0], at, engine);
      node = strip(node.arguments[0]); // The unmarked API is the same source without the marker.
    }
    if (mode === "marked") return param; // By construction: a bare slot that holds SQL throws at run time.
    // Unmarked API: the same source, where `${x}` is SQL when x happens to be a fragment.
    try {
      return fragment(node, at, engine);
    } catch (error) {
      if (!(error instanceof Refuse)) throw error;
      if (mode === "unmarked-optimistic" || provablyValue(node, at)) return param;
      return refuse(`cannot tell whether a slot is SQL or a value (${error.message})`);
    }
  };

  const provablyValue = (node: Node, at: At): boolean => {
    if (node.type === "Literal" || node.type === "TemplateLiteral" || node.type === "BinaryExpression" || node.type === "UnaryExpression") return true;
    if (node.type !== "Identifier") return false;
    let annotation = at.module.refs.get(node)?.annotation;
    const types = annotation?.type === "TSUnionType" ? annotation.types : annotation ? [annotation] : [];
    return types.length > 0 && types.every((t: Node) => ["TSStringKeyword", "TSNumberKeyword", "TSBooleanKeyword", "TSBigIntKeyword", "TSNullKeyword", "TSLiteralType"].includes(t.type));
  };

  const fragment = (input: Node, inAt: At, engine: Engine): Variant[] => {
    const at0 = { ...inAt, depth: inAt.depth + 1 };
    if (at0.depth > MAX_DEPTH) return refuse("recursive fragment");
    const direct = strip(input);
    // Member access and calls are looked at before names are chased, so that sql.empty and sql.join are seen.
    if (direct.type === "MemberExpression" && direct.property.name === "empty" && tagEngine(direct.object, at0)) return lit("");
    const { node, at } = chase(direct, at0);
    const self = (n: Node, a: At) => fragment(n, a, engine);
    if (node !== direct && node.type === "MemberExpression" && node.property.name === "empty" && tagEngine(node.object, at)) return lit("");
    if (node.type === "TaggedTemplateExpression") return template(node, at, engine);
    if (node.type === "ConditionalExpression") return choose(node, at, self, guard);
    if (node.type === "MemberExpression") return member(node, at, self, guard);
    if (node.type !== "CallExpression") return refuse(`not a fragment expression (${node.type})`);
    const method = sqlMethod(node, at);
    const args = node.arguments;
    const quote = engine === "mysql" || engine === "mariadb" ? "`" : '"';
    if (method === "raw") return strings(args[0], at).map((v) => ({ segs: v.s ? [{ k: "text", s: v.s } as Seg] : [], conds: v.conds }));
    if (method === "id") {
      let out = lit("");
      args.forEach((a: Node, i: number) => {
        if (a.type === "SpreadElement") refuse("spread identifier names");
        const names = strings(a, at).map((v) => ({ segs: [{ k: "text", s: (i ? "." : "") + quote + v.s.replaceAll(quote, quote + quote) + quote } as Seg], conds: v.conds }));
        out = product(out, names);
      });
      return out;
    }
    if (method === "list") {
      const items = strip(args[0]);
      if (items.type === "ArrayExpression" && items.elements.every((e: Node) => e.type !== "SpreadElement")) {
        return [{ segs: items.elements.flatMap((_: Node, i: number): Seg[] => (i ? [{ k: "text", s: ", " }, { k: "param" }] : [{ k: "param" }])), conds: new Map() }];
      }
      return [{ segs: [{ k: "repeat", body: [{ k: "param" }], sep: ", " }], conds: new Map() }];
    }
    if (method === "join") return joined(args, at, engine);
    if (method) return refuse(`sql.${method}`);
    return inline(node, at, engine);
  };

  const separatorOf = (node: Node, at: At): string => {
    const s = strings(node, at);
    return s.length === 1 ? s[0]!.s : refuse("a separator that varies");
  };

  const joined = (args: Node[], at: At, engine: Engine): Variant[] => {
    const separator = separatorOf(args[1], at);
    let list = strip(args[0]);
    let mapper: Node | undefined;
    if (list.type === "CallExpression" && list.callee.type === "MemberExpression" && list.callee.property.name === "map") {
      mapper = strip(list.arguments[0]);
      list = strip(list.callee.object);
    }
    let literal: { node: Node; at: At } | undefined;
    if (list.type === "ArrayExpression") literal = { node: list, at };
    else if (list.type === "Identifier") {
      const b = at.module.refs.get(list);
      if (b && (b.kind === "const" || b.kind === "import") && !at.env.has(b)) {
        const real = follow(b);
        const inner = real.kind === "const" && !real.assigned && !real.escaped ? frozen(real.init) : undefined;
        if (inner?.type === "ArrayExpression") literal = { node: inner, at: { ...at, module: real.module, env: new Map() } };
        else if (!mapper) return chase(list, at), refuse("join of an array that is not a frozen literal");
      }
    }
    if (mapper && (mapper.type !== "ArrowFunctionExpression" && mapper.type !== "FunctionExpression")) return refuse("map with a named callback");
    const elements: Variant[][] = [];
    if (literal) {
      for (const e of literal.node.elements) {
        if (!e || e.type === "SpreadElement") return refuse("spread or hole in a joined array");
        if (mapper) elements.push(call(mapper, [e], literal.at, at, engine));
        else elements.push(fragment(e, literal.at, engine));
      }
      let rows: { parts: Seg[][]; conds: Conds }[] = [{ parts: [], conds: new Map() }];
      for (const element of elements) {
        const next: typeof rows = [];
        for (const row of rows) for (const v of element) {
          const conds = merge(row.conds, v.conds);
          if (conds) next.push({ parts: v.segs.length ? [...row.parts, v.segs] : row.parts, conds });
          if (next.length > MAX_VARIANTS) refuse(`more than ${MAX_VARIANTS} variants`);
        }
        rows = next;
      }
      return rows.map((r) => ({ segs: r.parts.flatMap((p, i): Seg[] => (i ? [{ k: "text", s: separator }, ...p] : p)), conds: r.conds }));
    }
    if (!mapper) return refuse("join of an array built at run time");
    // An array of unknown length, mapped by a callback: one repeated shape.
    const body = call(mapper, [], at, at, engine);
    if (body.length !== 1 || body[0]!.conds.size > 0) return refuse("the joined rows do not all have one shape");
    if (body[0]!.segs.length === 0) return refuse("empty joined row");
    return [{ segs: [{ k: "repeat", body: body[0]!.segs, sep: separator }], conds: new Map() }];
  };

  /** Evaluates a fragment function with its parameters bound to argument expressions (or opaque). */
  const call = (fn: Node, args: Node[], argsAt: At, at: At, engine: Engine): Variant[] => {
    const env = new Map(at.env);
    const own = at.module.params.get(fn)!;
    for (const [i, binding] of own.entries()) {
      if (!binding) return refuse("destructured or default parameter in a fragment function");
      const arg = args[i];
      env.set(binding, arg ? { node: arg, env: argsAt.env, module: argsAt.module } : "opaque");
    }
    const inner: At = { module: at.module, env, depth: at.depth + 1, instance: { fn, id: instances++, up: at.instance } };
    if (inner.depth > MAX_DEPTH) return refuse("recursive fragment");
    if (fn.body.type !== "BlockStatement") return fragment(fn.body, inner, engine);
    const body = fn.body.body;
    const last = body.at(-1);
    if (last?.type !== "ReturnStatement" || !body.slice(0, -1).every((s: Node) => s.type === "VariableDeclaration" && s.kind === "const")) return refuse("a fragment function that is more than consts and one return");
    return fragment(last.argument, inner, engine);
  };
  const inline = (node: Node, at: At, engine: Engine): Variant[] => {
    if (node.callee.type !== "Identifier") return refuse("a method call returns the fragment");
    const callee = chase(node.callee, at);
    if (!["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"].includes(callee.node.type)) return refuse(`${node.callee.name} is not a local function`);
    if (node.arguments.some((a: Node) => a.type === "SpreadElement")) return refuse("spread arguments");
    return call(callee.node, node.arguments, at, { ...callee.at, depth: at.depth }, engine);
  };

  // ---- roots -----------------------------------------------------------------------------------------------------
  const queries: Query[] = [];
  const diagnostics: string[] = [];
  for (const file of files.map((f) => resolve(f))) {
    const module = load(file);
    const lineOf = (offset: number) => module.code.slice(0, offset).split("\n").length;
    const callees = new Set<Node>();
    const visit = (node: Node, owner: string) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) return void node.forEach((n) => visit(n, owner));
      if (owner === "" && node.type === "FunctionDeclaration") owner = node.id.name;
      if (owner === "" && node.type === "VariableDeclarator") owner = node.id.name ?? "";
      if (node.type === "CallExpression" && node.callee.type === "Identifier") {
        const engine = apiEngine(module.refs.get(node.callee), "run");
        if (engine) {
          callees.add(node.callee);
          const query: Query = { file, fn: owner, line: lineOf(node.start), engine };
          try {
            query.variants = fragment(node.arguments[0], { module, env: new Map(), depth: 0 }, engine);
          } catch (error) {
            if (!(error instanceof Refuse)) throw error;
            query.refused = error.message;
          }
          queries.push(query);
        }
      }
      for (const key in node) if (key !== "type") visit(node[key], owner);
    };
    visit(module.program, "");
    for (const [node, b] of module.refs) if (apiEngine(b, "run") && !callees.has(node)) diagnostics.push(`${file}:${lineOf(node.start)}: run escapes, queries through it are not seen`);
  }
  return { queries, diagnostics };
}
