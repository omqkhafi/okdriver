// Feeds one byte stream to the PostgreSQL core and writes down everything it tells its sink. Test code.
import { codecs } from "../../../src/engines/postgres/codecs.ts";
import { PostgresCore } from "../../../src/engines/postgres/core.ts";
import { seal } from "../../../src/platform/credentials.ts";
import type { ByteAllocator, Bytes, RowMode, WireSink } from "../../../src/platform/contracts/index.ts";

export const allocator: ByteAllocator = { alloc: (n) => Buffer.allocUnsafe(n), byteLength: (s) => Buffer.byteLength(s) };

export interface Receiver {
  receive(buf: Bytes, start: number, end: number): void;
  cancelKey(): unknown;
}
export type Make = (sink: WireSink, modes: readonly RowMode[]) => Receiver;

export const core: Make = (sink, modes) => {
  const made = new PostgresCore(sink, allocator, seal({ user: "u" }), codecs);
  for (const mode of modes) made.query("select", [], mode);
  return made;
};

/** Everything about a value that a caller could tell apart. */
export function show(v: unknown): string {
  if (typeof v === "bigint") return `${v}n`;
  if (v === undefined) return "undefined";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v !== "object" || v === null) return String(v);
  if (v instanceof Uint8Array) return `bytes(${Buffer.from(v).toString("hex")})`;
  if (v instanceof Error) return `${v.name}(${v.message})`;
  if (Array.isArray(v)) return `[${v.map(show).join(",")}]`;
  const proto = Object.getPrototypeOf(v) === Object.prototype ? "" : "other-prototype ";
  return `${proto}{${Object.getOwnPropertyNames(v).map((k) => `${k}:${show((v as Record<string, unknown>)[k])}`).join(",")}}`;
}

export function trace(make: Make, modes: readonly RowMode[], chunks: readonly Uint8Array[]): string[] {
  const events: string[] = [];
  const sink: WireSink = {
    // What was told, not the map's prototype: the core keeps the server's parameters in an object with
    // none (ADR 068), which tests/security/server-input.test.ts asserts.
    loggedIn: (info, tx) => events.push(`loggedIn ${show({ ...info, params: { ...info.params } })} ${tx}`),
    result: (result, tx) => events.push(`result ${show(result)} ${tx}`),
    failure: (error, tx, fatal) => events.push(`failure ${show(error)} ${tx} ${fatal}`),
    reply: (bytes) => events.push(`reply ${show(bytes)}`),
  };
  const core = make(sink, modes);
  // As a transport does it: one buffer, reused, with the chunk somewhere inside.
  const shared = Buffer.alloc(3 + Math.max(1, ...chunks.map((c) => c.length)));
  try {
    for (const chunk of chunks) {
      shared.fill(0xee);
      shared.set(chunk, 3);
      core.receive(shared, 3, 3 + chunk.length);
    }
  } catch (e) {
    events.push(`thrown ${show(e)}`);
  }
  events.push(`cancelKey ${show(core.cancelKey())}`);
  return events;
}
