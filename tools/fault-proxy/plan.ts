// A plan is plain data: which connection, which direction, where in its byte stream, and what happens
// there. A position is a byte count or a message, never a time or a socket chunk. A seed and the shape
// of a clean run (messages per connection and direction, no lengths) give one plan.
import type { Direction } from "./messages.ts";

export type Offset = number | "middle" | "last";

/**
 * The fault happens after N bytes of the stream have passed. `bytes` states N. `message` and `offset`
 * state it inside message K: offset 0 is the boundary before it, `middle` and `last` are resolved from
 * the length in its header. K equal to the number of messages is the boundary after the last.
 */
export type Position = { readonly bytes: number } | { readonly message: number; readonly offset: Offset };

export type Fault =
  /** The bytes from here on wait this long, once. */
  | { readonly kind: "delay"; readonly ms: number }
  /** The bytes from here on arrive in pieces of this size. */
  | { readonly kind: "fragment"; readonly size: number }
  /** Nothing more passes in this direction; both sockets stay open. */
  | { readonly kind: "silence" }
  /** A clean close (FIN) of both sides. */
  | { readonly kind: "close" }
  /** A reset (RST) of both sides. */
  | { readonly kind: "reset" };

export type Kind = Fault["kind"];
export const KINDS: readonly Kind[] = ["delay", "fragment", "silence", "close", "reset"];

export interface Plan {
  /** The seed it came from, where it came from one. */
  readonly seed?: number;
  /** The connection through the proxy, counted from 0 in the order accepted. */
  readonly connection: number;
  readonly direction: Direction;
  readonly at: Position;
  readonly fault: Fault;
}

/** Messages per connection and direction of a run without a fault. */
export type Shape = readonly { readonly up: number; readonly down: number }[];

/** mulberry32: the same seed gives the same numbers on every runtime. */
export function random(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return (below) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

export function faultOf(kind: Kind, next: (below: number) => number): Fault {
  if (kind === "delay") return { kind, ms: 5 + next(46) };
  if (kind === "fragment") return { kind, size: 1 + (next(2) === 0 ? 0 : next(16)) };
  return { kind };
}

export function planFromSeed(seed: number, shape: Shape): Plan {
  const next = random(seed);
  const places: { connection: number; direction: Direction; count: number }[] = [];
  shape.forEach((c, connection) => {
    for (const direction of ["up", "down"] as const) if (c[direction] > 0) places.push({ connection, direction, count: c[direction] });
  });
  // A message, not a connection, is drawn: a long conversation gets more of the seeds.
  let pick = next(places.reduce((sum, p) => sum + p.count + 1, 0));
  const place = places.find((p) => (pick -= p.count + 1) < 0)!;
  const message = pick + place.count + 1;
  const offset = message === place.count ? 0 : ([0, 1, "middle", "last"] as const)[next(4)]!;
  return { seed, connection: place.connection, direction: place.direction, at: { message, offset }, fault: faultOf(KINDS[next(KINDS.length)]!, next) };
}
