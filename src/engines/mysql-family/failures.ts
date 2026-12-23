// What the family states for the platform's failure semantics (ADR 064 decision 7, ADR 067).
import type { InFlightProbe } from "../../platform/contracts/index.ts";

/** White space and comments before the first word; `/*!` comments are code to the server and are not read. */
const SKIP = String.raw`^(?:\s|(?:--\s|#)[^\n]*\n|/\*(?!!)[\s\S]*?\*/)*`;
const REFUSED = new RegExp(`${SKIP}(?:set(?!\\s+transaction\\b)|use)\\b`, "i");

export function refusedOnPooled(sql: string): "session-statement-on-pooled-query" | undefined {
  return REFUSED.test(sql) ? "session-statement-on-pooled-query" : undefined;
}

export const inFlight: InFlightProbe = {
  // `key` is the greeting's connection id, a number; this skeleton has no parameters.
  lookup: (key) => ({ sql: `SELECT command FROM information_schema.processlist WHERE id = ${Number(key)}`, params: [] }),
  verdict(rows) {
    // The login proved that the id is the server's own (no proxy), so no row means the thread is gone.
    if (rows.length === 0) return "gone";
    return (rows[0] as unknown[])[0] === "Sleep" ? "gone" : "running";
  },
};
