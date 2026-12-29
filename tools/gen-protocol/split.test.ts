// A message that arrives in many reads (ADR 068 decision 10): what the reader copies and what it asks of
// the allocator.
import { expect, test } from "bun:test";
import type { ByteAllocator, Bytes } from "../../src/platform/contracts/index.ts";
import { codecs } from "../../src/engines/postgres/codecs.ts";
import { PostgresCore } from "../../src/engines/postgres/core.ts";
import { seal } from "../../src/platform/credentials.ts";

const MiB = 1024 * 1024;

test("one 32 MiB message in 64 KiB reads is copied a bounded number of times, and grown, not reserved", () => {
  let copied = 0;
  const sizes: number[] = [];
  const bytes: ByteAllocator = {
    alloc(n) {
      sizes.push(n);
      const out = Buffer.allocUnsafe(n);
      const set = out.set.bind(out);
      out.set = (source: ArrayLike<number>, offset?: number) => {
        copied += source.length;
        set(source, offset);
      };
      return out as Bytes;
    },
    byteLength: (s) => Buffer.byteLength(s),
  };
  const size = 32 * MiB;
  const message = Buffer.alloc(size, "x");
  message.write("D");
  message.writeInt32BE(size - 1, 1);
  message.writeInt16BE(1, 5);
  message.writeInt32BE(size - 11, 7);
  const lengths: number[] = [];
  const core = new PostgresCore({ reply: () => {}, loggedIn: () => {}, result: (r) => lengths.push((r.rows[0] as string[])[0]!.length), failure: () => {} }, bytes, seal({ user: "u" }), codecs);
  const ready = Buffer.from("Z\0\0\0\x05I", "latin1");
  core.receive(ready, 0, ready.length);
  // What the session sets once login has completed.
  core.messageLimit = 64 * MiB;
  core.query("select", [], "raw");
  // One text column: a row that nothing described is refused (ADR 081).
  const described = Buffer.from("T\0\0\0\x1a\0\x01v\0\0\0\0\0\0\0\0\0\0\x19\xff\xff\xff\xff\xff\xff\0\0", "latin1");
  core.receive(described, 0, described.length);
  const read = Buffer.alloc(64 * 1024);
  sizes.length = 0;
  copied = 0;
  for (let o = 0; o < size; o += read.length) {
    const n = message.copy(read, 0, o, o + read.length);
    core.receive(read, 0, n);
    if (o === 0) expect(sizes).toEqual([64 * 1024]);
  }
  core.receive(Buffer.from("C\0\0\0\x0dSELECT 1\0Z\0\0\0\x05I", "latin1"), 0, 20);
  console.log(`bytes copied for one ${size} byte message in ${read.length} byte reads: ${copied}; allocations: ${sizes.length}, ${sizes.reduce((a, b) => a + b, 0)} bytes`);
  expect(lengths).toEqual([size - 11]);
  expect(copied).toBeLessThan(2.5 * size);
});
