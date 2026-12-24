// D1 and Durable Objects give the SQLite code token inside the message and no other field. Only the
// token is read; the message is never copied.
import { COMMENT } from "../../platform/contracts/index.ts";
import { byCode, changesSession, type Classified } from "./shared.ts";

export function classify(raw: unknown): Classified {
  const message = raw instanceof Error ? raw.message : "";
  // The primary code is the last one that is not named as the extended one.
  return byCode([...message.matchAll(/(?<!extended: )\bSQLITE_[A-Z]+(?:_[A-Z]+)*/g)].at(-1)?.[0]);
}

/**
 * D1 and Durable Objects (ADR 071): `ATTACH` and temporary objects are refused by the service, and a
 * PRAGMA write stays on the service's own connection, which every caller has and nothing here can
 * close. Both run every statement of a string, so every statement is read. `defer_foreign_keys` ends
 * with its transaction.
 */
export const sharedState = {
  scope: "shared",
  changedBy: (sql: string): boolean =>
    /pragma|attach|detach|temp/i.test(sql) &&
    sql
      .replace(COMMENT, " ")
      .split(";")
      .some((one) => changesSession(one, "defer_foreign_keys")),
} as const;
