// The toy tag. One rule makes it extractable: a slot is a bound value unless it is written sql.use(...).
// A Fragment in a bare slot throws, so a bare slot can never turn out to be SQL at run time.

export type Engine = "postgres" | "mysql" | "mariadb" | "sqlite";
export type Value = string | number | boolean | bigint | Date | Uint8Array | null | readonly Value[];

type Part = { text: string } | { value: Value };

export class Fragment {
  constructor(readonly engine: Engine, readonly parts: readonly Part[]) {}
}

class Use {
  constructor(readonly fragment: Fragment) {}
}

export interface Sql {
  (strings: TemplateStringsArray, ...slots: (Value | Use)[]): Fragment;
  /** The only way to put SQL inside SQL. */
  use(fragment: Fragment): Use;
  /** A quoted, dot-joined identifier. */
  id(...names: string[]): Fragment;
  /** Escape hatch: the text goes in as it is. */
  raw(text: string): Fragment;
  /** One placeholder per value, comma separated. Refuses an empty list. */
  list(values: readonly Value[]): Fragment;
  /** Empty fragments are dropped. Refuses an empty array. */
  join(fragments: readonly Fragment[], separator: string): Fragment;
  readonly empty: Fragment;
}

export function makeSql(engine: Engine): Sql {
  const make = (parts: readonly Part[]) => new Fragment(engine, parts);
  const own = (f: unknown): Fragment => {
    if (!(f instanceof Fragment)) throw new TypeError("expected a fragment");
    if (f.engine !== engine) throw new TypeError(`fragment of ${f.engine} used in ${engine}`);
    return f;
  };
  const value = (v: unknown): Part => {
    if (v === undefined) throw new TypeError("undefined is not a value");
    if (v instanceof Fragment) throw new TypeError("a fragment in a bare slot: write sql.use(...)");
    if (Array.isArray(v) && engine !== "postgres") throw new TypeError("array values are PostgreSQL only");
    const scalar = v === null || Array.isArray(v) || v instanceof Date || v instanceof Uint8Array;
    if (typeof v === "function" || (typeof v === "object" && !scalar)) throw new TypeError("not a value");
    return { value: v as Value };
  };
  const tag = ((strings: TemplateStringsArray, ...slots: unknown[]) => {
    const parts: Part[] = [{ text: strings[0]! }];
    slots.forEach((slot, i) => {
      if (slot instanceof Use) parts.push(...own(slot.fragment).parts);
      else parts.push(value(slot));
      parts.push({ text: strings[i + 1]! });
    });
    return make(parts);
  }) as Sql;
  const quote = engine === "mysql" || engine === "mariadb" ? "`" : '"';
  return Object.assign(tag, {
    use: (f: Fragment) => new Use(own(f)),
    id: (...names: string[]) => {
      if (names.length === 0 || names.some((n) => typeof n !== "string" || n === "")) throw new TypeError("bad identifier");
      return make([{ text: names.map((n) => quote + n.replaceAll(quote, quote + quote) + quote).join(".") }]);
    },
    raw: (text: string) => {
      if (typeof text !== "string") throw new TypeError("raw takes a string");
      return make([{ text }]);
    },
    list: (values: readonly Value[]) => {
      if (values.length === 0) throw new TypeError("empty list");
      return make(values.flatMap((v, i) => (i ? [{ text: ", " }, value(v)] : [value(v)])));
    },
    join: (fragments: readonly Fragment[], separator: string) => {
      if (fragments.length === 0) throw new TypeError("empty join");
      const kept = fragments.map(own).filter((f) => f.parts.some((p) => "value" in p || p.text !== ""));
      return make(kept.flatMap((f, i) => (i ? [{ text: separator }, ...f.parts] : [...f.parts])));
    },
    empty: make([]),
  });
}

export interface Statement {
  engine: Engine;
  text: string;
  values: Value[];
}

export const recorded: Statement[] = [];

export function render(fragment: Fragment): Statement {
  let text = "";
  const values: Value[] = [];
  for (const part of fragment.parts) {
    if ("text" in part) text += part.text;
    else {
      values.push(part.value);
      text += fragment.engine === "postgres" ? `$${values.length}` : "?";
    }
  }
  return { engine: fragment.engine, text, values };
}

/** The query door. A fragment that never reaches run() is not a query. The toy records instead of sending. */
export function run(fragment: Fragment): Statement {
  const statement = render(fragment);
  recorded.push(statement);
  return statement;
}
