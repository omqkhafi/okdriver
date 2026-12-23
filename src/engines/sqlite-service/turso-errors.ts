// SHIM (FS-23): the Turso binding gives no SQLite code (`code` is "GenericFailure"), only English prose.
// This is the one place that reads it. tests/contract/service-turso.test.ts provokes each class on the
// real binding and fails when the words change.
import type { Classified } from "./shared.ts";

const MESSAGES: readonly (readonly [RegExp, Classified["class"], Classified["outcome"]])[] = [
  [/ constraint failed/, "constraint", "rejected-effects-possible"],
  [/syntax error|no such /, "syntax", "rejected-no-effects"],
  [/statement was interrupted/, "timeout", "rejected-effects-possible"],
  [/database is (?:locked|busy)/, "timeout", "rejected-no-effects"],
];

export function classify(raw: unknown): Classified {
  const message = raw instanceof Error ? raw.message : "";
  const found = MESSAGES.find(([pattern]) => pattern.test(message));
  return found === undefined ? { class: "internal", outcome: "unknown" } : { class: found[1], outcome: found[2] };
}
