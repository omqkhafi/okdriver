// What the generated tests call. It builds inputs and compares outcomes itself; it shares no code
// with the codecs under test.
import { expect } from "bun:test";

type ErrorClass = new (...args: never[]) => Error;
type Decoder = (b: Uint8Array, s: number, e: number, decimals: number) => unknown;
type Encoder = (v: unknown, out: Uint8Array, at: number) => number;
type Tagged = null | { [tag: string]: any };

const FILL = 0xaa;

export function fromHex(hex: string): Uint8Array {
  return Uint8Array.from({ length: hex.length / 2 }, (_, i) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

export function revive(value: Tagged): unknown {
  if (value === null) return null;
  const [tag, body] = Object.entries(value)[0] as [string, any];
  switch (tag) {
    case "bigint":
      return BigInt(body);
    case "number":
      return Number(body);
    case "bytes":
      return fromHex(body);
    case "interval":
      return { months: body.months, days: body.days, microseconds: BigInt(body.microseconds) };
    case "array":
      return (body as Tagged[]).map(revive);
    case "range":
      return { ...body, lower: revive(body.lower), upper: revive(body.upper) };
    default:
      return body;
  }
}

function codeOf(errors: ErrorClass, run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(errors);
    return (error as { code: string }).code;
  }
  throw new Error("expected a CodecError");
}

/** The value sits between other bytes, so that a decoder that ignores its bounds is seen. */
function framed(wire: string): [Uint8Array, number, number] {
  const bytes = fromHex(wire);
  const buffer = new Uint8Array(bytes.length + 6).fill(FILL);
  buffer.set(bytes, 3);
  return [buffer, 3, 3 + bytes.length];
}

export function checkDecode(errors: ErrorClass, decode: Decoder, wire: string, expected: Tagged, decimals = 6): void {
  const [buffer, s, e] = framed(wire);
  if (expected !== null && "error" in expected) expect(codeOf(errors, () => decode(buffer, s, e, decimals))).toBe(expected.error);
  else expect(decode(buffer, s, e, decimals)).toStrictEqual(revive(expected) as any);
}

export function checkValue(errors: ErrorClass, decode: (v: unknown) => unknown, input: Tagged, expected: Tagged): void {
  const value = revive(input);
  if (expected !== null && "error" in expected) expect(codeOf(errors, () => decode(value))).toBe(expected.error);
  else expect(decode(value)).toStrictEqual(revive(expected) as any);
}

const untouched = (buffer: Uint8Array): boolean => buffer.every((byte) => byte === FILL);

export function checkEncode(errors: ErrorClass, encode: unknown, value: Tagged, outcome: { error?: string; wire?: string; result?: Tagged }): void {
  const input = revive(value);
  if (outcome.result !== undefined) {
    expect((encode as (v: unknown) => unknown)(input)).toStrictEqual(revive(outcome.result) as any);
    return;
  }
  const write = encode as Encoder;
  if (write.length === 1) {
    expect(codeOf(errors, () => (encode as (v: unknown) => unknown)(input))).toBe(outcome.error as string);
    return;
  }
  const out = new Uint8Array(1024).fill(FILL);
  if (outcome.error !== undefined) {
    expect(codeOf(errors, () => write(input, out, 7))).toBe(outcome.error);
    expect(untouched(out)).toBe(true);
    return;
  }
  const bytes = fromHex(outcome.wire as string);
  const end = write(input, out, 7);
  expect([...out.slice(7, end)]).toEqual([...bytes]);
  // ADR 059: nothing outside what the encoder reports, and no write at all when it does not fit.
  expect(untouched(out.subarray(0, 7)) && untouched(out.subarray(end))).toBe(true);
  const exact = new Uint8Array(bytes.length);
  expect(write(input, exact, 0)).toBe(bytes.length);
  expect([...exact]).toEqual([...bytes]);
  if (bytes.length > 0) {
    const short = new Uint8Array(bytes.length - 1).fill(FILL);
    expect(codeOf(errors, () => write(input, short, 0))).toBe("buffer-too-small");
    expect(untouched(short)).toBe(true);
  }
}

const HOSTILE: unknown[] = [undefined, {}, [], Symbol("s"), () => 1, new Date(0), true, { toString: () => "1" }, Object.create(null), new Map()];

/** `takesEmptyArray`: `[]` is a value of an array encoder. */
export function checkHostile(errors: ErrorClass, encode: unknown, valueLevel: boolean, takesEmptyArray = false): void {
  for (const value of HOSTILE) {
    if (takesEmptyArray && Array.isArray(value)) continue;
    const out = new Uint8Array(64).fill(FILL);
    codeOf(errors, () => (valueLevel ? (encode as (v: unknown) => unknown)(value) : (encode as Encoder)(value, out, 0)));
    expect(untouched(out)).toBe(true);
  }
}

/** Seeded, so a failure repeats. */
export function random(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * below);
  };
}

/** Truncated, extended, bit-flipped and random input ends in a value or a CodecError. */
export function checkMutations(errors: ErrorClass, decode: Decoder, wires: [string, number][]): void {
  const next = random(62);
  const attempt = (bytes: Uint8Array, decimals: number): void => {
    try {
      decode(bytes, 0, bytes.length, decimals);
    } catch (error) {
      expect(error).toBeInstanceOf(errors);
    }
  };
  for (const [wire, decimals] of wires) {
    const bytes = fromHex(wire);
    for (let n = 0; n < Math.min(bytes.length, 64); n++) attempt(bytes.slice(0, n), decimals);
    attempt(Uint8Array.from([...bytes, 0]), decimals);
    for (let round = 0; round < 100 && bytes.length > 0; round++) {
      const copy = bytes.slice();
      copy[next(copy.length)] = next(256);
      attempt(copy, decimals);
    }
  }
  for (let round = 0; round < 200; round++) attempt(Uint8Array.from({ length: next(40) }, () => next(256)), 6);
}

export interface ShapeCell {
  name: string;
  input: any;
  expect: Tagged;
  fixed: boolean;
}

/** A PostgreSQL DataRow body or a MySQL binary row, written from the protocol layout. */
export function wireRow(engine: string, cells: (Uint8Array | null)[], fixed: boolean[]): Uint8Array {
  const out: number[] = [];
  if (engine === "postgres") {
    out.push(cells.length >> 8, cells.length & 255);
    for (const cell of cells) {
      const n = cell === null ? -1 : cell.length;
      out.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, ...(cell ?? []));
    }
  } else if (engine === "mysql-text") {
    for (const cell of cells) {
      if (cell === null) out.push(0xfb);
      else out.push(cell.length, ...cell);
    }
  } else {
    const bitmap = new Array<number>((cells.length + 9) >> 3).fill(0);
    cells.forEach((cell, i) => {
      if (cell === null) bitmap[(i + 2) >> 3]! |= 1 << ((i + 2) & 7);
    });
    out.push(0, ...bitmap);
    cells.forEach((cell, i) => {
      if (cell === null) return;
      if (!fixed[i]) out.push(cell.length);
      out.push(...cell);
    });
  }
  return Uint8Array.from(out);
}

export function checkShape(errors: ErrorClass, engine: string, decode: unknown, raw: unknown, cells: ShapeCell[]): void {
  const names = cells.map((c) => c.name);
  const want = Object.fromEntries(cells.map((c) => [c.name, revive(c.expect)]));
  const nulls = Object.fromEntries(names.map((n) => [n, null]));
  const check = (row: unknown, expected: object): void => {
    expect(Object.keys(row as object)).toEqual(names);
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
    expect(row).toStrictEqual(expected);
  };
  if (engine === "sqlite") {
    const run = decode as (c: unknown[]) => unknown;
    check(run(cells.map((c) => revive(c.input))), want);
    check(run(cells.map(() => null)), nulls);
    expect((raw as (c: unknown[]) => unknown[])(cells.map(() => null))).toEqual(cells.map(() => null));
    codeOf(errors, () => run([]));
    return;
  }
  const run = decode as (b: Uint8Array, at: number, end: number) => unknown;
  const fixed = cells.map((c) => c.fixed);
  const bytes = cells.map((c) => fromHex(c.input));
  const row = wireRow(engine, bytes, fixed);
  check(run(row, 0, row.length), want);
  const empty = wireRow(engine, cells.map(() => null), fixed);
  check(run(empty, 0, empty.length), nulls);
  const rawCells = (raw as typeof run)(row, 0, row.length) as (string | Uint8Array)[];
  rawCells.forEach((cell, i) => {
    expect(typeof cell === "string" ? new TextEncoder().encode(cell) : cell).toEqual(bytes[i] as Uint8Array);
  });
  for (let end = 0; end < row.length; end++) codeOf(errors, () => run(row, 0, end));
  codeOf(errors, () => run(Uint8Array.from([...row, 0]), 0, row.length + 1));
}
