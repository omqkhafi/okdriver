// The conversation of each connection as message types and the transaction status, read from the bytes a
// transport carries. Its own framing: neither the driver's reader nor the scripted server's. It keeps no
// query text, parameter or cell.
import type { Bytes, TransportFactory } from "../../src/platform/contracts/index.ts";

export type Protocol = "postgres" | "mysql";

export interface Conversation {
  readonly up: string[];
  readonly down: string[];
}

type Take = (chunk: Uint8Array) => void;

/** Cuts a stream into messages: `size` gives the whole length of the one at the start, once known. */
function cut(size: (b: Buffer) => number | undefined, message: (m: Buffer) => void): Take {
  let held: Buffer = Buffer.alloc(0);
  return (chunk) => {
    held = Buffer.concat([held, chunk]);
    for (let n = size(held); n !== undefined && held.length >= n; n = size(held)) {
      message(held.subarray(0, n));
      held = held.subarray(n);
    }
  };
}

function postgres(to: Conversation): { up: Take; down: Take } {
  let started = false;
  const up = cut(
    (b) => (!started ? (b.length >= 4 ? b.readInt32BE(0) : undefined) : b.length >= 5 ? 1 + b.readInt32BE(1) : undefined),
    (m) => {
      if (started) return void to.up.push(String.fromCharCode(m[0]!));
      started = true;
      to.up.push(m.readInt32BE(4) === 80877102 ? "cancel" : "startup");
    },
  );
  const down = cut(
    (b) => (b.length >= 5 ? 1 + b.readInt32BE(1) : undefined),
    (m) => {
      const type = String.fromCharCode(m[0]!);
      if (type === "Z") return void to.down.push(`Z ${String.fromCharCode(m[5]!)}`);
      if (type !== "E" && type !== "N") return void to.down.push(type);
      const code = m.toString("latin1", 5).split("\0").find((field) => field.startsWith("C"));
      to.down.push(`${type} ${code?.slice(1)}`);
    },
  );
  return { up, down };
}

function mysql(to: Conversation): { up: Take; down: Take } {
  const size = (b: Buffer): number | undefined => (b.length >= 4 ? 4 + b.readUIntLE(0, 3) : undefined);
  let logins = 0;
  const up = cut(size, (m) => {
    if (m[3] === 0 && m.length > 4) return void to.up.push(`command ${m[4]!.toString(16).padStart(2, "0")}`);
    to.up.push(logins++ === 0 ? "login" : "auth");
  });
  let step: "greeting" | "login" | "head" | "columns" | "rows" = "greeting";
  let columns = 0;
  /** The status of an OK packet: its second field behind two length-encoded numbers of one byte here. */
  const status = (m: Buffer): string => (m.readUInt16LE(7) & 1 ? "T" : "I");
  const down = cut(size, (m) => {
    const first = m[4];
    if (step === "greeting") {
      step = "login";
      return void to.down.push("greeting");
    }
    if (step === "columns") {
      to.down.push("column");
      if (--columns === 0) step = "rows";
      return;
    }
    if (first === 0xff) {
      step = step === "login" ? "login" : "head";
      return void to.down.push(`err ${m.readUInt16LE(5)}`);
    }
    if (step === "rows") {
      if (first !== 0xfe) return void to.down.push("row");
      step = "head";
      return void to.down.push(`end ${status(m)}`);
    }
    if (step === "login" && first === 0xfe) return void to.down.push("auth-switch");
    if (first === 0) {
      step = "head";
      return void to.down.push(`ok ${status(m)}`);
    }
    columns = first!;
    step = "columns";
    to.down.push(`columns ${columns}`);
  });
  return { up, down };
}

/** `inner`, with every byte of every connection also read into `conversations`, in the order opened. */
export function tapped(protocol: Protocol, inner: TransportFactory, conversations: Conversation[]): TransportFactory {
  return () => {
    const transport = inner();
    const conversation: Conversation = { up: [], down: [] };
    const read = (protocol === "postgres" ? postgres : mysql)(conversation);
    return {
      alloc: (n: number): Bytes => transport.alloc(n),
      byteLength: (text) => transport.byteLength(text),
      sending: () => transport.sending?.() === true,
      close: () => transport.close(),
      write: (chunk) => {
        read.up(chunk);
        transport.write(chunk);
      },
      open: (endpoint, events, signal) => {
        conversations.push(conversation);
        return transport.open(
          endpoint,
          {
            data: (b, s, e) => {
              read.down(b.subarray(s, e));
              events.data(b, s, e);
            },
            end: (error) => events.end(error),
          },
          signal,
        );
      },
    };
  };
}
