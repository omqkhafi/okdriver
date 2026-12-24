// A simulated network behind the driver's `TransportFactory`. Latency, the sizes of the pieces, how long
// bytes stay in the sending process, refused connects and faults all come from the seed. A fault is one of
// tools/fault-proxy (plan.ts) at a byte position, drawn when its connection opens.
import type { Bytes, Transport, TransportEvents, TransportFactory } from "../../platform/contracts/index.ts";
import { allocator, SimBytes } from "./bytes.ts";
import { KINDS, pick, type Direction, type Kind, type Plan, type Random } from "./plan.ts";
import type { Time } from "./time.ts";
import type { Trace } from "./trace.ts";

/** The server's side of one connection. */
export interface Link {
  readonly id: number;
  send(bytes: Uint8Array): void;
  close(): void;
}
export interface Peer {
  data(bytes: Uint8Array): void;
  /** The client closed, or the connection was broken. */
  gone(): void;
}
export interface Listener {
  accept(link: Link): Peer;
}

export interface NetworkOptions {
  /** The share of connections that get a fault. */
  faults: number;
  /** The most virtual milliseconds one hop usually takes. */
  readonly latency: number;
}

/** What the driver did with its transports, for the judge. */
export interface Observed {
  /** Writes on a transport after the driver closed it or was told that it had ended. */
  late: number;
}

interface Stream {
  /** Bytes that entered it. */
  sent: number;
  /** When its latest piece arrives: a stream keeps its order. */
  last: number;
  silent: boolean;
  fragment: number;
  extra: number;
}

const stream = (): Stream => ({ sent: 0, last: 0, silent: false, fragment: 0, extra: 0 });

interface Connection {
  readonly id: number;
  readonly up: Stream;
  readonly down: Stream;
  plan: Plan | undefined;
  events: TransportEvents | undefined;
  peer: Peer | undefined;
  /** The driver closed it. */
  closed: boolean;
  /** The driver was told that it ended. */
  ended: boolean;
  /** Broken by a fault: nothing more passes. */
  broken: boolean;
  /** When the last written byte leaves the sending process. */
  departs: number;
}

export class Network {
  private readonly connections: Connection[] = [];
  readonly observed: Observed = { late: 0 };
  /** Delivery buffer, overwritten after each call: bytes are valid only during it (ADR 050). */
  private readonly inbox = new SimBytes(65536);

  private readonly time: Time;
  private readonly next: Random;
  private readonly trace: Trace;
  private readonly listener: Listener;
  readonly options: NetworkOptions;
  /** True for the protocol's closing message, which may be written to a peer that has gone. */
  private readonly terminate: (chunk: Uint8Array) => boolean;

  constructor(time: Time, next: Random, trace: Trace, listener: Listener, options: NetworkOptions, terminate: (chunk: Uint8Array) => boolean) {
    this.time = time;
    this.next = next;
    this.trace = trace;
    this.listener = listener;
    this.options = options;
    this.terminate = terminate;
  }

  private latency(): number {
    const r = this.next(10);
    if (r < 4) return 0;
    if (r < 7) return 1;
    if (r < 9) return this.next(this.options.latency + 1);
    return this.next(this.options.latency * 6 + 1);
  }

  private draw(id: number): Plan | undefined {
    if (this.next(1000) >= this.options.faults * 1000) return undefined;
    const direction: Direction = this.next(2) === 0 ? "up" : "down";
    const kind: Kind = pick(this.next, KINDS);
    // Most conversations of a run are short: the early bytes are drawn more often.
    const bytes = this.next(this.next(2) === 0 ? 120 : 1200);
    const fault =
      kind === "delay"
        ? { kind, ms: this.next(2) === 0 ? 5 + this.next(200) : 1000 + this.next(60_000) }
        : kind === "fragment"
          ? { kind, size: 1 + this.next(16) }
          : { kind };
    return { connection: id, direction, at: { bytes }, fault };
  }

  readonly transport: TransportFactory = (): Transport => {
    let c: Connection | undefined;
    return {
      alloc: allocator.alloc,
      byteLength: allocator.byteLength,
      open: (_endpoint, events, signal) => {
        const id = this.connections.length;
        const refused = this.next(1000) < this.options.faults * 150;
        const opened: Connection = { id, up: stream(), down: stream(), plan: undefined, events: undefined, peer: undefined, closed: false, ended: false, broken: false, departs: 0 };
        c = opened;
        this.connections.push(opened);
        if (!refused) opened.plan = this.draw(id);
        this.trace.add(id, ">", "open");
        return new Promise<void>((resolve, reject) => {
          const abort = (): void => reject(new Error("aborted"));
          if (signal.aborted || opened.closed) return abort();
          signal.addEventListener("abort", abort, { once: true });
          const after = this.latency() + this.latency();
          opened.down.last = this.time.now + after;
          this.time.after(after, `down ${id}`, () => {
            signal.removeEventListener("abort", abort);
            if (opened.closed || signal.aborted) return;
            if (refused) {
              opened.broken = true;
              this.trace.add(id, "<", "refused");
              return reject(new Error("refused"));
            }
            this.trace.add(id, "<", "accepted");
            opened.events = events;
            opened.peer = this.listener.accept(this.link(opened));
            resolve();
          });
        });
      },
      write: (chunk: Bytes) => {
        const conn = c;
        if (conn === undefined) return;
        if (conn.closed || conn.ended) {
          if (!this.terminate(chunk)) {
            this.observed.late++;
            this.trace.add(conn.id, ">", `late-write ${chunk.length}`);
          }
          return;
        }
        // Now and then a write stays in the process for a while: `sending()` is true meanwhile.
        const stays = this.next(20) === 0 ? this.next(this.options.latency * 8 + 1) : 0;
        conn.departs = Math.max(conn.departs, this.time.now) + stays;
        this.pass(conn, "up", new Uint8Array(chunk), conn.departs - this.time.now);
      },
      sending: () => c !== undefined && c.departs > this.time.now,
      close: () => {
        const conn = c;
        if (conn === undefined || conn.closed) return;
        conn.closed = true;
        this.trace.add(conn.id, ">", "close");
        if (!conn.broken && !conn.up.silent) this.gone(conn);
      },
    };
  };

  private link(c: Connection): Link {
    return {
      id: c.id,
      send: (bytes) => {
        if (!c.broken) this.pass(c, "down", bytes.slice(), 0);
      },
      close: () => {
        if (!c.broken && !c.down.silent) this.end(c, "fin");
      },
    };
  }

  /** Tells the server, behind what is already on its way to it. */
  private gone(c: Connection): void {
    this.arrive(c, c.up, "up", this.latency(), () => {
      this.trace.add(c.id, ">", "gone");
      const peer = c.peer;
      c.peer = undefined;
      peer?.gone();
    });
  }

  /** Tells the driver, behind what is already on its way to it. */
  private end(c: Connection, how: "fin" | "rst"): void {
    this.arrive(c, c.down, "down", this.latency(), () => {
      if (c.closed || c.ended || c.events === undefined) return;
      c.ended = true;
      this.trace.add(c.id, "<", how);
      c.events.end(how === "rst" ? new Error("connection reset") : undefined);
    });
  }

  private arrive(c: Connection, s: Stream, direction: Direction, delay: number, run: () => void): void {
    s.last = Math.max(s.last, this.time.now + delay);
    this.time.after(s.last - this.time.now, `${direction} ${c.id}`, run);
  }

  /** Puts bytes on one direction: in pieces, late, or not at all. */
  private pass(c: Connection, direction: Direction, bytes: Uint8Array, held: number): void {
    const s = c[direction];
    let rest = bytes;
    while (rest.length > 0) {
      if (s.silent || c.broken) return;
      const plan = c.plan;
      let size = rest.length;
      if (s.fragment > 0) size = Math.min(size, s.fragment);
      else if (size > 1 && this.next(8) === 0) size = 1 + this.next(size);
      let fires = false;
      if (plan !== undefined && plan.direction === direction && "bytes" in plan.at) {
        const left = plan.at.bytes - s.sent;
        if (left < size) {
          fires = true;
          size = Math.max(0, left);
        }
      }
      if (size > 0) {
        const piece = rest.slice(0, size);
        rest = rest.subarray(size);
        s.sent += size;
        this.deliver(c, direction, piece, held);
      }
      if (fires) this.fire(c, direction, plan!);
    }
  }

  private fire(c: Connection, direction: Direction, plan: Plan): void {
    c.plan = undefined;
    const s = c[direction];
    const { fault } = plan;
    this.trace.add(c.id, direction === "up" ? ">" : "<", `fault ${fault.kind}`);
    if (fault.kind === "delay") s.extra = fault.ms;
    else if (fault.kind === "fragment") s.fragment = fault.size;
    else if (fault.kind === "silence") s.silent = true;
    else {
      const how = fault.kind === "close" ? "fin" : "rst";
      this.end(c, how);
      this.gone(c);
      c.broken = true;
    }
  }

  private deliver(c: Connection, direction: Direction, piece: Uint8Array, held: number): void {
    const s = c[direction];
    const extra = s.extra;
    s.extra = 0;
    this.arrive(c, s, direction, held + extra + this.latency(), () => {
      if (direction === "up") {
        this.trace.add(c.id, ">", `bytes ${piece.length}`);
        c.peer?.data(piece);
        return;
      }
      if (c.closed || c.ended || c.events === undefined) return;
      this.trace.add(c.id, "<", `bytes ${piece.length}`);
      for (let o = 0; o < piece.length && !c.closed; o += this.inbox.length) {
        const n = Math.min(this.inbox.length, piece.length - o);
        this.inbox.set(piece.subarray(o, o + n), 0);
        c.events.data(this.inbox, 0, n);
        this.inbox.fill(0xa5, 0, n);
      }
    });
  }

  /** The driver has closed it or was told that it ended, or nothing can reach it: not the server's concern. */
  live(id: number): boolean {
    const c = this.connections[id]!;
    return !c.closed && !c.ended && !c.broken && !c.up.silent && !c.down.silent;
  }
}
