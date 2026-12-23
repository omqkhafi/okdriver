// What `bun:test` gives tests/security, over `node:test` and `node:assert`, so that the same test files
// run on Node (`util.inspect` differs between the two runtimes). Only what those files use: a matcher that
// is not here throws, it does not pass.
import assert from "node:assert/strict";

export { after as afterAll, afterEach, before as beforeAll, describe, test } from "node:test";

export function expect(actual) {
  const matchers = (negated) => {
    const check = (pass, text) => assert.ok(pass !== negated, `expected ${text}${negated ? " not" : ""} to hold for ${String(actual)}`);
    return {
      toBe: (expected) => check(Object.is(actual, expected), `toBe(${String(expected)})`),
      toEqual: (expected) => (negated ? assert.notDeepStrictEqual(actual, expected) : assert.deepStrictEqual(actual, expected)),
      toBeInstanceOf: (type) => check(actual instanceof type, `toBeInstanceOf(${type.name})`),
      toBeUndefined: () => check(actual === undefined, "toBeUndefined()"),
      toContain: (part) => check(actual.includes(part), `toContain(${String(part)})`),
      toMatch: (pattern) => check(pattern.test(actual), `toMatch(${pattern})`),
    };
  };
  return { ...matchers(false), not: matchers(true) };
}
