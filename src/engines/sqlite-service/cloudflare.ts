// D1 and Durable Objects give the SQLite code token inside the message and no other field. Only the
// token is read; the message is never copied.
import { byCode, type Classified } from "./shared.ts";

export function classify(raw: unknown): Classified {
  const message = raw instanceof Error ? raw.message : "";
  // The primary code is the last one that is not named as the extended one.
  return byCode([...message.matchAll(/(?<!extended: )\bSQLITE_[A-Z]+(?:_[A-Z]+)*/g)].at(-1)?.[0]);
}
