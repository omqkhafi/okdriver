// The first words of a statement that leaves state on the connection that runs it: ATTACH, DETACH, a
// PRAGMA with a value and a temporary object. An engine that has these statements asks here; the platform
// itself does not. First words only: a best-effort guard.

/** After white space, comments and empty statements. */
export const LEAD: string = /^(?:\s|;|--[^\n]*(?:\n|$)|\/\*[^*]*(?:\*(?!\/)[^*]*)*(?:\*\/|$))*/.source;
export const COMMENT: RegExp = /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;

/** The cheap test: an ordinary statement fails on its first word and nothing is allocated. */
const WORD = new RegExp(`${LEAD}(?:pragma|attach|detach|create)\\b`, "i");
const EXPLAINED_WORD = new RegExp(`${LEAD}(?:pragma|attach|detach|create|explain)\\b`, "i");
const EXPLAIN = /^[\s;]*explain\s+(?:query\s+plan\s+)?(?=pragma\b)/i;

const NAME = /(?:"[^"]*"|'[^']*'|`[^`]*`|\[[^\]]*\]|\w+)/.source;
/** A PRAGMA with a value, as `name = v` or `name(v)`, with an optional schema. */
const PRAGMA_VALUE = new RegExp(`^[\\s;]*pragma\\s*(?:(${NAME})\\s*\\.\\s*)?(${NAME})\\s*([=(])`, "i");
const TEMPORARY = /^[\s;]*create\s+(?:(?:temp|temporary)\b|(?:unique\s+|virtual\s+)?(?:table|view|index|trigger)\s+(?:if\s+not\s+exists\s+)?(?:temp|"temp"|'temp'|`temp`|\[temp\])\s*\.)/i;

/** Pragmas whose argument says what to read. */
export const READING_PRAGMAS: RegExp = /^(?:table_info|table_xinfo|table_list|index_list|index_info|index_xinfo|foreign_key_list|foreign_key_check|integrity_check|quick_check)$/;

export type SessionStatement =
  | { readonly kind: "database" | "temporary" }
  /** `name` and `schema` without quotes, in lower case. */
  | { readonly kind: "pragma"; readonly schema: string | undefined; readonly name: string; readonly form: "=" | "(" };

const bare = (name: string): string => name.replace(/^["'`[]|["'`\]]$/g, "").toLowerCase();

/** `explained`: a PRAGMA behind EXPLAIN counts too, for a library that applies it while it prepares. */
export function sessionStatement(sql: string, explained = false): SessionStatement | undefined {
  if (!(explained ? EXPLAINED_WORD : WORD).test(sql)) return undefined;
  let text = sql.replace(COMMENT, " ");
  if (explained) text = text.replace(EXPLAIN, "");
  if (/^[\s;]*(?:attach|detach)\b/i.test(text)) return { kind: "database" };
  if (TEMPORARY.test(text)) return { kind: "temporary" };
  const [, schema, name, form] = PRAGMA_VALUE.exec(text) ?? [];
  if (name === undefined) return undefined;
  return { kind: "pragma", schema: schema === undefined ? undefined : bare(schema), name: bare(name), form: form as "=" | "(" };
}
