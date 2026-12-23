// The code, the taxonomy and the contract document say the same words.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkContract } from "../../tools/contract/check.ts";
import { ERROR_CLASSES, PHASES, RETRIES, STATEMENT_OUTCOMES, TRANSACTION_STATES } from "../../src/platform/contracts/index.ts";
import { CONDITIONS } from "../../src/platform/failures.ts";

const root = join(import.meta.dir, "../..");
const json = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));
const schema = json("spec/error-taxonomy.schema.json").$defs;
const taxonomy = json("spec/errors/taxonomy.json").conditions as Record<string, string>[];
const contract = json("spec/driver-contract/contract.json");

describe("vocabulary", () => {
  test("the error vocabularies are the schema's", () => {
    expect<readonly string[]>(ERROR_CLASSES).toEqual(schema.class.enum);
    expect<readonly string[]>(PHASES).toEqual(schema.phase.enum);
    expect<readonly string[]>(STATEMENT_OUTCOMES).toEqual(schema.statementOutcome.enum);
    expect<readonly string[]>(TRANSACTION_STATES).toEqual(schema.transactionState.enum);
    expect<readonly string[]>(RETRIES).toEqual(schema.retry.enum);
  });

  test("the platform's conditions copy the taxonomy", () => {
    for (const [id, row] of Object.entries(CONDITIONS)) {
      const declared = taxonomy.find((c) => c.id === id);
      expect(declared, id).toBeDefined();
      const { class: cls, phase = "execute", statementOutcome, retry, message } = declared!;
      expect({ id, class: row.class, phase: row.phase, statementOutcome: row.statementOutcome, retry: row.retry, message: row.message }).toEqual({ id, class: cls!, phase: phase as typeof row.phase, statementOutcome: statementOutcome!, retry: retry!, message: message! } as never);
    }
  });

  test("the contract document is valid and every behaviour a test names is in it", () => {
    expect(checkContract(json("spec/contract.schema.json"), contract)).toEqual([]);
    const ids = new Set((contract.behaviours as { id: string }[]).map((b) => b.id));
    const named = new Set<string>();
    for (const file of readdirSync(import.meta.dir).filter((f) => f.endsWith(".ts"))) {
      for (const [, title = ""] of readFileSync(join(import.meta.dir, file), "utf8").matchAll(/\btest(?:\.skipIf\([^)]*\))?\(\s*"([^"]+)"/g)) {
        for (const [id] of (title.split(":")[0] ?? "").matchAll(/\b[a-z-]+\.[a-z-]+\b/g)) named.add(id);
      }
    }
    named.delete("real.server");
    expect(named.size).toBeGreaterThan(20);
    expect([...named].filter((id) => !ids.has(id))).toEqual([]);
  });
});
