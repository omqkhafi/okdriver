// Question 2 only, never a verdict: rung 2 split in halves. Each variant is the direct client with one
// half replaced by the FS-01 code, so its cost against direct can be paired like any rung.
//   x-encode   FS-01 PgCore.encode into a new ByteWriter, then take(); direct receive
//   x-decode   direct encode; FS-01 PgCore.receive
//   x-writer   direct encode, then only copied through a new Uint8Array (two ArrayBuffers a query)
//   x-after-encode, x-after-decode   the same split of the redesigned PgCore (src/after)
import net from "node:net";
import { PgCore } from "../src/before/engines/postgres/index.ts";
import { ByteWriter } from "../src/before/platform/index.ts";
import { newPgCore as newAfterCore } from "../src/after/engines/postgres/index.ts";
import { directQueryBytes, directStartup } from "./direct-pg.ts";

const SQL = "SELECT $1::int8";
const dec = new TextDecoder();
export type Variant = "x-encode" | "x-decode" | "x-writer" | "x-after-encode" | "x-after-decode";

export async function openAblation(variant: Variant, port: number): Promise<{ query(i: number): Promise<bigint>; close(): Promise<void> }> {
  const core = new PgCore(); // parses login for every variant, so the state machine is in step
  const sock = net.connect({ host: "127.0.0.1", port });
  sock.setNoDelay(true);
  await new Promise<void>((r, j) => { sock.once("connect", r); sock.once("error", j); });
  let done: ((v: bigint) => void) | undefined;
  let ready: (() => void) | undefined;
  let carry: Buffer | null = null;
  let value = 0n;
  let id = 1;
  const direct = (chunk: Buffer): void => {
    const b = carry === null ? chunk : Buffer.concat([carry, chunk]);
    let off = 0;
    while (b.length - off >= 5) {
      const len = b.readUInt32BE(off + 1);
      if (b.length - off - 1 < len) break;
      const t = b[off]!;
      if (t === 0x44) value = BigInt(b.toString("latin1", off + 11, off + 11 + b.readInt32BE(off + 7)));
      else if (t === 0x5a) done?.(value);
      off += 1 + len;
    }
    carry = off < b.length ? b.subarray(off) : null;
  };
  const after = newAfterCore({
    ready: () => ready?.(),
    result: (_c, rows) => done?.(rows[0]![0] as bigint),
    failure: (e) => { throw e; },
  });
  let useCore = true;
  sock.on("data", (b: Buffer) => {
    if (variant === "x-after-encode" || variant === "x-after-decode") {
      // Login goes through the redesigned core, so its state machine is past startup.
      if (!useCore && variant === "x-after-encode") return direct(b);
      return after.receive(b);
    }
    if (!useCore) return direct(b);
    for (const ev of core.receive(b, b.length)) {
      if (ev.kind === "ready") ready?.();
      else if (ev.kind === "result") done?.(BigInt(dec.decode(ev.result.rows[0]![0] as Uint8Array)));
    }
  });
  const logged = new Promise<void>((r) => (ready = r));
  sock.write(directStartup("postgres", "fs01"));
  await logged;
  useCore = variant === "x-decode" || variant === "x-after-decode";
  return {
    query(i) {
      const v = String(2n ** 53n + BigInt(i));
      let bytes: Uint8Array;
      if (variant === "x-after-encode") {
        bytes = after.query(SQL, [2n ** 53n + BigInt(i)]);
      } else if (variant === "x-encode") {
        const w = new ByteWriter(128);
        core.encode({ kind: "query", id: id++, sql: SQL, params: [{ tag: 0, data: v }] }, w);
        bytes = w.take();
      } else if (variant === "x-writer") {
        const d = directQueryBytes(v);
        const w = new ByteWriter(128);
        w.bytes(d);
        bytes = w.take();
      } else {
        bytes = directQueryBytes(v);
        // the core expects to have seen the query it is about to answer
        if (variant === "x-decode") (core as unknown as { queue: number[] }).queue.push(id++);
      }
      return new Promise((resolve) => { done = resolve; sock.write(bytes); });
    },
    close: async () => { sock.destroy(); },
  };
}
