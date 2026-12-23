// Hermetic: no server, no timing. Checks the frozen rule's arithmetic on inputs with known answers.
import { expect, test } from "bun:test";
import { bootstrap, combine, judge, median, mulberry32, nullHolds } from "./stats.ts";

const rule = { maxUpper: 1.05, maxLogWidthValue: Math.log(1.1) };

test("median of odd and even lengths", () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 3, 2])).toBe(2.5);
});

test("the three verdicts and the width gate", () => {
  expect(judge({ median: 1.02, lo: 1.0, hi: 1.05 }, rule)).toBe("pass");
  expect(judge({ median: 1.08, lo: 1.051, hi: 1.1 }, rule)).toBe("measurable");
  expect(judge({ median: 1.05, lo: 1.05, hi: 1.08 }, rule)).toBe("inconclusive");
  expect(judge({ median: 1.4, lo: 1.3, hi: 1.5 }, rule)).toBe("inconclusive"); // too wide, whatever it says
  // The gate is relative: an absolute width of 0.14 around 1.80 is as narrow as 0.08 around 1.02.
  expect(judge({ median: 1.8, lo: 1.73, hi: 1.87 }, rule)).toBe("measurable");
});

test("A/A must contain 1.00 and be narrow", () => {
  expect(nullHolds({ median: 1, lo: 0.98, hi: 1.02 }, rule)).toBe(true);
  expect(nullHolds({ median: 1.02, lo: 1.01, hi: 1.03 }, rule)).toBe(false);
  expect(nullHolds({ median: 1, lo: 0.9, hi: 1.1 }, rule)).toBe(false);
});

test("a rung over cells", () => {
  expect(combine(["pass", "pass"])).toBe("pass");
  expect(combine(["pass", "inconclusive"])).toBe("inconclusive");
  expect(combine(["inconclusive", "measurable"])).toBe("measurable");
  expect(combine([])).toBe("inconclusive");
});

test("the bootstrap recovers a known ratio, is seeded, and widens when processes differ", () => {
  const rnd = mulberry32(1);
  const around = (m: number): number[] => Array.from({ length: 12 }, () => m + (rnd() - 0.5) * 0.02);
  const same = Array.from({ length: 8 }, () => around(1.2));
  const differ = Array.from({ length: 8 }, (_, i) => around(1.2 + (i - 3.5) * 0.02));
  const a = bootstrap(same, 2000, 7);
  expect(a).toEqual(bootstrap(same, 2000, 7));
  expect(a.lo).toBeLessThanOrEqual(1.2);
  expect(a.hi).toBeGreaterThanOrEqual(1.2);
  const b = bootstrap(differ, 2000, 7);
  expect(b.hi - b.lo).toBeGreaterThan(a.hi - a.lo);
});
