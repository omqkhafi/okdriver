// A TCP proxy that breaks one connection where a plan says (plan.ts). For tests, against any server or
// pooler. It holds no payload once it is forwarded and records none: message types and lengths, and
// byte counts. A plan by message needs `protocol` and a plaintext stream; a plan by bytes needs neither.
import net from "node:net";
import { Framer, type Direction, type Link, type Message, type Protocol } from "../../src/verify/recorder/framing.ts";
import type { Tap } from "../../src/verify/recorder/index.ts";
import type { Plan } from "./plan.ts";

export interface ProxyOptions {
  readonly target: { readonly host: string; readonly port: number };
  readonly protocol?: Protocol;
  readonly plan?: Plan;
  /** Default 0: any free port. */
  readonly port?: number;
  readonly host?: string;
  /**
   * One for each connection accepted, fed with what the proxy passes on, in each direction: with
   * `Recorder.connection` it records a driver that is not ours (ADR 079).
   */
  readonly record?: () => Tap;
  /**
   * Each chunk of the client is passed on only this long after it was read, in order. What a client writes
   * without waiting for the server is then read, and recorded, before the server can answer any of it, so
   * that a recording has the same lines from run to run (ADR 080).
   */
  readonly holdClientMs?: number;
  /** Once for every message that passed the framer, also one the fault then held back. */
  readonly onMessage?: (connection: number, direction: Direction, index: number, message: Message) => void;
}

export interface Stream {
  /** Bytes passed on. */
  bytes: number;
  /** Complete messages among them. */
  readonly messages: Message[];
}

export interface Fired {
  readonly connection: number;
  readonly direction: Direction;
  /** Bytes passed on before the fault: exactly these reached the other side. */
  readonly bytes: number;
  /** The complete messages among them. */
  readonly messages: readonly Message[];
}

export interface FaultProxy {
  readonly host: string;
  readonly port: number;
  readonly connections: readonly { readonly up: Stream; readonly down: Stream }[];
  /** Set when the plan's position is reached. */
  readonly fired: Fired | undefined;
  /** Resolves when every connection has ended on both sides, so that all it carried has passed. */
  drained(): Promise<void>;
  close(): Promise<void>;
}

/** What one direction writes to its far side: in order, late or in pieces where the plan says. */
class Outlet {
  private readonly queue: (Buffer | "end")[] = [];
  private waiting = false;
  delayMs = 0;
  size = 0;

  constructor(private readonly to: net.Socket) {}

  put(item: Buffer | "end"): void {
    this.queue.push(item);
    this.pump();
  }

  private pump(): void {
    if (this.waiting) return;
    if (this.delayMs > 0 && this.queue.length > 0) {
      const ms = this.delayMs;
      this.delayMs = 0;
      return this.later((next) => setTimeout(next, ms));
    }
    for (let item = this.queue.shift(); item !== undefined; item = this.queue.shift()) {
      if (this.to.destroyed || this.to.writableEnded) continue;
      if (item === "end") this.to.end();
      else if (this.size === 0) this.to.write(item);
      else {
        this.to.write(item.subarray(0, this.size));
        if (item.length > this.size) this.queue.unshift(item.subarray(this.size));
        // A turn between two pieces, so that each leaves by itself.
        return this.later((next) => setImmediate(next));
      }
    }
  }

  private later(wait: (next: () => void) => void): void {
    this.waiting = true;
    wait(() => {
      this.waiting = false;
      this.pump();
    });
  }

  /** After what was written has left. */
  flushed(then: () => void): void {
    if (this.to.destroyed || this.to.writableEnded) return then();
    this.to.write(Buffer.alloc(0), () => then());
  }
}

export function startProxy(options: ProxyOptions): Promise<FaultProxy> {
  const { plan, protocol } = options;
  if (plan !== undefined && "message" in plan.at && protocol === undefined) throw new Error("a plan by message needs a protocol");
  const connections: { up: Stream; down: Stream }[] = [];
  const sockets = new Set<net.Socket>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  /** Called each time the last open socket closes. */
  const empty: (() => void)[] = [];
  let fired: Fired | undefined;

  const server = net.createServer({ allowHalfOpen: true }, (client) => {
    const connection = connections.length;
    const record = { up: { bytes: 0, messages: [] as Message[] }, down: { bytes: 0, messages: [] as Message[] } };
    connections.push(record);
    const upstream = net.connect({ ...options.target, allowHalfOpen: true });
    const link: Link = { bare: false };
    const tap = options.record?.();
    /** Set by close and reset: nothing more passes either way. */
    let dead = false;
    for (const s of [client, upstream]) {
      sockets.add(s);
      s.setNoDelay(true);
      s.on("error", () => {});
      s.on("close", () => {
        sockets.delete(s);
        if (sockets.size === 0) for (const done of empty.splice(0)) done();
      });
    }

    const pipe = (direction: Direction, from: net.Socket, to: net.Socket): void => {
      const outlet = new Outlet(to);
      const stream = record[direction];
      const framer = protocol === undefined ? undefined : new Framer(protocol, direction, link);
      const mine = plan !== undefined && plan.connection === connection && plan.direction === direction ? plan : undefined;
      let seen = 0;
      let silent = false;
      let done = false;
      /** Bytes seen and not passed on: those of the message whose header decides the position. */
      let held: number[] = [];
      /** Where the message named by the plan begins and how long it is, once known. */
      let begin: number | undefined;
      let size: number | undefined;
      const complete: { end: number; message: Message }[] = [];

      /** The byte count at which the fault happens; undefined while the stream has not told. */
      const target = (): number | undefined => {
        const at = mine!.at;
        if ("bytes" in at) return at.bytes;
        if (begin === undefined) return undefined;
        if (typeof at.offset === "number") return begin + at.offset;
        if (size === undefined) return undefined;
        return begin + (at.offset === "middle" ? Math.floor(size / 2) : size - 1);
      };
      const look = (): void => {
        const at = mine!.at;
        if ("bytes" in at || framer!.index !== at.message) return;
        begin = framer!.start;
        size = framer!.length;
      };
      /** The header of the named message is being read and the position depends on it. */
      const undecided = (): boolean => begin !== undefined && size === undefined && target() === undefined && seen > begin;

      const pass = (count: number): void => {
        if (count <= 0) return;
        const bytes = Buffer.from(held.slice(0, count));
        held = held.slice(count);
        stream.bytes += bytes.length;
        while (complete.length > 0 && complete[0]!.end <= stream.bytes) stream.messages.push(complete.shift()!.message);
        if (direction === "up") tap?.client(bytes);
        else tap?.server(bytes);
        if (direction === "up" && options.holdClientMs !== undefined) outlet.delayMs ||= options.holdClientMs;
        outlet.put(bytes);
      };

      const fire = (n: number): void => {
        pass(n - stream.bytes);
        done = true;
        fired = { connection, direction, bytes: stream.bytes, messages: [...stream.messages] };
        const fault = mine!.fault;
        if (fault.kind === "delay") outlet.delayMs = fault.ms;
        else if (fault.kind === "fragment") outlet.size = fault.size;
        else if (fault.kind === "silence") silent = true;
        else {
          dead = true;
          held = [];
          if (fault.kind === "close") {
            client.end();
            upstream.end();
          } else {
            // The reset must not overtake what passed before it: it waits until that has left.
            outlet.flushed(() => {
              const timer = setTimeout(() => {
                timers.delete(timer);
                client.resetAndDestroy();
                upstream.resetAndDestroy();
              }, 10);
              timers.add(timer);
            });
          }
        }
      };

      const take = (chunk: Buffer): void => {
        if (dead || silent) return;
        for (let i = 0; i < chunk.length; i++) {
          held.push(chunk[i]!);
          seen++;
          if (framer !== undefined) {
            const index = framer.index;
            if (mine !== undefined && !done) look();
            const message = framer.push(chunk[i]!);
            if (mine !== undefined && !done && "message" in mine.at && index === mine.at.message) {
              begin ??= message === undefined ? framer.start : framer.start - message.length;
              size ??= message === undefined ? framer.length : message.length;
            }
            if (message !== undefined) {
              complete.push({ end: framer.start, message });
              options.onMessage?.(connection, direction, index, message);
            }
            if (mine !== undefined && !done) look();
          }
          if (mine !== undefined && !done) {
            const n = target();
            if (n !== undefined && n <= seen) {
              fire(n);
              if (dead || silent) return;
              // Delay and fragment let the rest of the chunk through.
            }
          }
        }
        // One write for the chunk. A header that still decides the position stays here.
        pass(undecided() ? begin! - stream.bytes : held.length);
      };

      // The boundary before the first byte.
      if (mine !== undefined) {
        if (framer !== undefined) look();
        const n = target();
        if (n !== undefined && n <= 0) fire(0);
      }
      from.on("data", take);
      from.on("end", () => {
        if (dead || silent) return;
        pass(held.length);
        outlet.put("end");
      });
      from.on("close", (hadError) => {
        // A side that was reset, not closed, is passed on as such.
        if (hadError && !dead && !silent) to.destroy();
      });
    };
    pipe("up", client, upstream);
    pipe("down", upstream, client);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    const host = options.host ?? "127.0.0.1";
    server.listen(options.port ?? 0, host, () => {
      resolve({
        host,
        port: (server.address() as net.AddressInfo).port,
        connections,
        get fired() {
          return fired;
        },
        drained: () => new Promise((done) => (sockets.size === 0 ? done() : empty.push(done))),
        close: () =>
          new Promise((closed) => {
            for (const timer of timers) clearTimeout(timer);
            for (const s of sockets) s.destroy();
            server.close(() => closed());
          }),
      });
    });
  });
}
