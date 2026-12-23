// Records what a real MySQL or MariaDB sends to the hand-written core:
// `bun tools/gen-protocol/fixtures/record-mysql.ts <mysql|mariadb> host:port/user/database` (empty password).
// The request bytes are the hand-written core's own.
import { writeFileSync } from "node:fs";
import { connect } from "node:net";
import type { RowMode } from "../../../src/platform/contracts/index.ts";
import { hand, replay, type Session, type Step } from "../harness/mysql-drive.ts";

const [engine, address = ""] = process.argv.slice(2);
const [, host, port, user, database] = /^(.+):(\d+)\/(.+)\/(.+)$/.exec(address) ?? [];
if (database === undefined || user !== "okd" || (engine !== "mysql" && engine !== "mariadb")) throw new Error("usage: record-mysql.ts <mysql|mariadb> host:port/okd/database");
// utf8mb4_0900_ai_ci and utf8mb4_general_ci, as each engine's profile names them.
const collation = engine === "mysql" ? 255 : 45;

const q = (sql: string, mode: RowMode = "array"): Step => ({ sql, mode });
const numbers = (n: number): string => `with recursive t(g) as (select 1 union all select g + 1 from t where g < ${n}) `;

const data: Step[] = [
  q(`${numbers(1000)}select cast(g as signed) as id, md5(g) as hash, case when g % 3 = 0 then null else repeat('x', g % 50) end as pad, g as n, g % 2 = 0 as even, g / 7e0 as ratio from t`, "object"),
];

/** One pass of everything the core reads. */
const pass = (i: number): Step[] => [
  q(`select ${i} as id`, "object"),
  q("select 1 as a, 'two' as b, null as c, x'00ff' as d, cast(9223372036854775807 as signed) as e, 1.5e0 as f, cast(1.50 as decimal(6,2)) as g, cast('2024-01-02' as date) as h"),
  q("select 'héllo ✓' as t, x'ff00' as b", "raw"),
  q("select 1 as `__proto__`, 2 as `näme`", "object"),
  q("select 1 from dual where false"),
  q("select 1/0"),
  q("select nonsense"),
  q("create temporary table if not exists okd_r (a int primary key)"),
  q("insert into okd_r values (1),(2),(3),(4),(5),(6),(7)"),
  q("insert into okd_r values (1)"),
  q("delete from okd_r"),
  q("start transaction"),
  q("insert into okd_r values (8)"),
  q("select * from nowhere"),
  q("select a from okd_r", "object"),
  q("commit and chain"),
  q("select a from okd_r for update"),
  q("rollback"),
  q("set @x = 'a b'"),
  q(`${numbers(3)}select g, concat(g, repeat('y', 300)) as long_text from t`, "object"),
];

const sessions: { [name: string]: { database: string | null; steps: Step[] } } = {
  data: { database, steps: data },
  mixed: { database, steps: Array.from({ length: 6 }, (_, i) => pass(i)).flat() },
  // Small enough to split at every byte: one pass, a reset, and the statement behind it.
  splits: { database, steps: [...pass(0), { reset: true }, q("select 1 as after_reset", "object")] },
  "no-database": { database: null, steps: [q("select database() as d", "object"), { reset: true }, q("select 2")] },
};

async function record(name: string, session: Session): Promise<void> {
  const chunks: Buffer[] = [];
  const socket = connect(Number(port), host);
  let events = 0;
  let done: () => void = () => {};
  const finished = new Promise<void>((resolve) => (done = resolve));
  // The login and one answer for each command or reset.
  const expected = session.steps.length + 1;
  const driven = replay(
    session,
    (event, a, _b, fatal) => {
      if (event === "failure" && fatal === true) throw new Error(`fatal error while recording ${name}: ${JSON.stringify(a)}`);
      // A reset reports each of its commands; the last is the read-back of the pins.
      events++;
    },
    (bytes) => void socket.write(bytes),
  );
  const core = hand(driven.sink, session);
  driven.attach(core);
  let quiet: NodeJS.Timeout | undefined;
  socket.on("data", (b) => {
    chunks.push(Buffer.from(b));
    core.receive(b as Buffer, 0, b.length);
    clearTimeout(quiet);
    quiet = setTimeout(done, 500);
  });
  await finished;
  if (events < expected) throw new Error(`${name}: ${events} answers for ${expected - 1} commands`);
  socket.destroy();
  const stream = Buffer.concat(chunks);
  writeFileSync(new URL(`./${engine}-${name}.bin`, import.meta.url), stream);
  writeFileSync(new URL(`./${engine}-${name}.json`, import.meta.url), `${JSON.stringify({ database: session.database, collation: session.collation, steps: session.steps })}\n`);
  console.log(`${engine}-${name}: ${stream.length} bytes, ${session.steps.length} commands, ${events} answers`);
}

for (const [name, session] of Object.entries(sessions)) await record(name, { ...session, collation });
