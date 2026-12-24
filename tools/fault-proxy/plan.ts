// A plan is plain data: which connection, which direction, where in its byte stream, and what happens
// there. A position is a byte count or a message, never a time or a socket chunk. A seed and the shape
// of a clean run (messages per connection and direction, no lengths) give one plan. The vocabulary and
// the generator are the simulator's (src/verify/sim/plan.ts): one seed means the same numbers in both.
import { KINDS, random, type Direction, type Fault, type Kind, type Plan } from "../../src/verify/sim/plan.ts";

export * from "../../src/verify/sim/plan.ts";

/** Messages per connection and direction of a run without a fault. */
export type Shape = readonly { readonly up: number; readonly down: number }[];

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
