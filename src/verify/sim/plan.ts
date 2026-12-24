// The seeded generator and the fault vocabulary, shared by the simulator and tools/fault-proxy/plan.ts.
// A plan is plain data: which connection, which direction, where in its byte stream, and what happens
// there.

/** `up`: client to server. `down`: server to client. */
export type Direction = "up" | "down";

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
  /** The connection, counted from 0 in the order accepted. */
  readonly connection: number;
  readonly direction: Direction;
  readonly at: Position;
  readonly fault: Fault;
}

export type Random = (below: number) => number;

/** mulberry32: the same seed gives the same numbers on every runtime. */
export function random(seed: number): Random {
  let state = seed >>> 0;
  return (below) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

export const pick = <T>(next: Random, list: readonly T[]): T => list[next(list.length)] as T;
