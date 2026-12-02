// Research code, not production-ready, never exported from src/. Shared by the three readers: delivery with the planted faults.
import type { CommonEvent, Fault, Position, Sink } from '../lib/types.ts';

/** Hands events to the consumer. A correct reader calls txn() once per committed transaction; the faults live here. */
export class Delivery {
  private connections = 0;
  private droppedNext = false;
  dropped = 0;
  constructor(private sink: Sink, private fault?: Fault) {}

  newConnection(): void { this.connections++; this.droppedNext = this.fault === 'drop-first-after-reconnect' && this.connections > 1; }
  get earlyDeliver(): boolean { return this.fault === 'early-deliver'; }

  /** Everything the consumer sees goes through here. */
  put(events: CommonEvent[]): void {
    if (this.droppedNext && events.length > 0 && events[0]!.kind !== 'heartbeat') { this.droppedNext = false; this.dropped++; events = events.slice(1); }
    if (events.length > 0) this.sink(events);
  }
}

export interface Pending { begin?: CommonEvent; events: CommonEvent[] }

/** Position helper for the plain-offset fault on the binlog readers. */
export const faultFile = (first: string | null, now: string): string => first ?? now;

export const samePos = (a: Position | null, b: Position | null): boolean => JSON.stringify(a) === JSON.stringify(b);
