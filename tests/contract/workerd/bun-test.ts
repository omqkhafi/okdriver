// What `bun:test` gives the shared suites, inside workerd (the D1 binding and Durable Object storage
// exist only there). Only what those files use: a matcher that is not here throws, it does not pass.
import assert from "node:assert/strict";

type Work = () => unknown;
interface Suite {
  name: string;
  tests: { name: string; work: Work; skip: boolean }[];
  before: Work[];
  after: Work[];
}
let suites: Suite[] = [];
let open: Suite | undefined;

export function describe(name: string, body: () => void): void {
  suites.push((open = { name, tests: [], before: [], after: [] }));
  body();
  open = undefined;
}
const add = (skip: boolean) => (name: string, work: Work) => void open!.tests.push({ name, work, skip });
export const test = Object.assign(add(false), { skipIf: (skip: boolean) => add(skip) });
export const beforeAll = (work: Work): void => void open!.before.push(work);
export const afterAll = (work: Work): void => void open!.after.push(work);

export function expect(actual: any) {
  const matchers = (negated: boolean) => {
    const check = (pass: boolean, text: string): void => assert.ok(pass !== negated, `expected ${text}${negated ? " not" : ""} to hold for ${String(actual)}`);
    return {
      toBe: (expected: unknown) => check(Object.is(actual, expected), `toBe(${String(expected)})`),
      toEqual: (expected: unknown) => (negated ? assert.notDeepStrictEqual(actual, expected) : assert.deepEqual(actual, expected)),
      toBeInstanceOf: (type: Function) => check(actual instanceof type, `toBeInstanceOf(${type.name})`),
      toBeDefined: () => check(actual !== undefined, "toBeDefined()"),
      toBeUndefined: () => check(actual === undefined, "toBeUndefined()"),
      toBeGreaterThan: (n: number) => check(actual > n, `toBeGreaterThan(${n})`),
      toContain: (part: unknown) => check(actual.includes(part), `toContain(${String(part)})`),
      toThrow: (part: string) => assert.throws(actual, (e: Error) => e.message.includes(part)),
    };
  };
  return {
    ...matchers(false),
    not: matchers(true),
    rejects: { toThrow: (part: string) => assert.rejects(actual, (e: Error) => e.message.includes(part)) },
  };
}

export interface Outcome {
  readonly name: string;
  readonly verdict: "pass" | "fail" | "skip";
  readonly detail?: string;
}

const bounded = async (work: Work): Promise<void> => {
  let timer: ReturnType<typeof setTimeout>;
  await Promise.race([work(), new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("timed out")), 5000)))]).finally(() => clearTimeout(timer));
};

/** Runs what was described since the last call. */
export async function run(): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const suite of suites.splice(0)) {
    const report = async (name: string, work: Work): Promise<void> => {
      try {
        await bounded(work);
        out.push({ name: `${suite.name} > ${name}`, verdict: "pass" });
      } catch (e) {
        out.push({ name: `${suite.name} > ${name}`, verdict: "fail", detail: e instanceof Error ? `${e.message}\n${e.stack}` : String(e) });
      }
    };
    for (const work of suite.before) await bounded(work);
    for (const t of suite.tests) {
      if (t.skip) out.push({ name: `${suite.name} > ${t.name}`, verdict: "skip" });
      else await report(t.name, t.work);
    }
    for (const work of suite.after) await bounded(work);
  }
  return out;
}
