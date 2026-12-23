// Records what a real PostgreSQL sends to the hand-written core: `bun tools/gen-protocol/fixtures/record.ts host:port/user/database`
// (trust authentication). The request bytes are the hand-written core's own. The cancel key is overwritten.
import { writeFileSync } from "node:fs";
import { connect } from "node:net";
import { PostgresCore } from "../../../src/engines/postgres/core.ts";
import { codecs } from "../../../src/engines/postgres/codecs.ts";
import { seal } from "../../../src/platform/credentials.ts";
import type { RowMode, WireSink } from "../../../src/platform/contracts/index.ts";

const [, host, port, user, database] = /^(.+):(\d+)\/(.+)\/(.+)$/.exec(process.argv[2] ?? "") ?? [];
if (database === undefined) throw new Error("usage: record.ts host:port/user/database");

const allocator = { alloc: (n: number) => Buffer.allocUnsafe(n), byteLength: (s: string) => Buffer.byteLength(s) };

type Step = readonly [sql: string, mode: RowMode, params?: readonly (string | null)[]];

const data: Step[] = [
  ["select g::int8 as id, md5(g::text) as hash, case when g % 3 = 0 then null else repeat('x', g % 50) end as pad, g::int4 as n, (g % 2 = 0) as even, g::float8 / 7 as ratio from generate_series(1, 1200) g", "object"],
];

const mixed: Step[] = [];
for (let i = 0; i < 12; i++) {
  mixed.push(
    ["select $1::int8 as id", "object", [String(i)]],
    ["select 1 as a, 'two'::text as b, null::int4 as c, '\\x00ff'::bytea as d", "array"],
    ["select $1::text as t", "raw", ["héllo ✓"]],
    ["select 1 as \"__proto__\", 2 as \"näme\"", "object"],
    ["select 1 where false", "array"],
    ["", "array"],
    ["select 1/0", "array"],
    ["create temp table if not exists okd_r (a int)", "array"],
    ["insert into okd_r select generate_series(1, 7)", "array"],
    ["delete from okd_r", "array"],
    ["do $$ begin raise notice 'a notice'; end $$", "array"],
    ["begin", "array"],
    ["select nonsense", "array"],
    ["rollback", "array"],
    ["set application_name = 'okd-record'", "array"],
    ["select g, g::text || repeat('y', 300) as long from generate_series(1, 3) g", "object"],
  );
}

async function record(name: string, steps: readonly Step[]): Promise<void> {
  const chunks: Buffer[] = [];
  let answered: () => void = () => {};
  const next = (): Promise<void> => new Promise((resolve) => (answered = resolve));
  const socket = connect(Number(port), host);
  const sink: WireSink = {
    loggedIn: () => answered(),
    result: () => answered(),
    failure: (_e, _t, fatal) => {
      if (fatal) throw new Error(`fatal error while recording ${name}`);
      answered();
    },
    reply: (b) => void socket.write(b),
  };
  const core = new PostgresCore(sink, allocator, seal({ user: user!, database: database! }), codecs);
  socket.on("data", (b) => {
    chunks.push(Buffer.from(b));
    core.receive(b as Buffer, 0, b.length);
  });
  let done = next();
  socket.write(core.start());
  await done;
  const modes: RowMode[] = [];
  for (const [sql, mode, params] of steps) {
    done = next();
    modes.push(mode);
    socket.write(core.query(sql, params ?? [], mode));
    await done;
  }
  socket.end(core.terminate());
  const stream = Buffer.concat(chunks);
  for (let off = 0; off < stream.length; off += 1 + stream.readInt32BE(off + 1)) if (stream[off] === 0x4b) stream.set([0, 0, 0, 7, 0, 0, 0, 9], off + 5);
  writeFileSync(new URL(`./${name}.bin`, import.meta.url), stream);
  writeFileSync(new URL(`./${name}.json`, import.meta.url), `${JSON.stringify({ modes })}\n`);
  console.log(`${name}: ${stream.length} bytes, ${modes.length} commands`);
}

await record("data", data);
await record("mixed", mixed);
