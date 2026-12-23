// Feeds one byte stream to the hand-written MySQL-family core and to the generated one and writes down
// everything each tells its sink. Commands are issued as they were recorded: one at a time, each after
// the answer to the one before. Test and benchmark code.
import { MysqlFamilyCore } from "../../../src/engines/mysql-family/core.ts";
import { seal } from "../../../src/platform/credentials.ts";
import type { ByteAllocator, SealedCredentials, WireSink } from "../../../src/platform/contracts/index.ts";
import { allocator, show } from "./drive.ts";
import { replay, type Receiver, type Session } from "./mysql-replay.ts";
import { GeneratedMysqlCore } from "./mysql-core.ts";

export { replay, type Receiver, type Session, type Step } from "./mysql-replay.ts";

export type Make = (sink: WireSink, session: Session, bytes?: ByteAllocator) => Receiver;

const credentials = (database: string | null): SealedCredentials => seal({ user: "okd", ...(database === null ? {} : { database }) });

export const hand: Make = (sink, session, bytes = allocator) => new MysqlFamilyCore(sink, bytes, credentials(session.database), { collation: session.collation });
export const generatedWith = (Core: typeof GeneratedMysqlCore): Make => (sink, session, bytes = allocator) => new Core(sink, bytes, credentials(session.database), { collation: session.collation });
export const generated: Make = generatedWith(GeneratedMysqlCore);

export function trace(make: Make, session: Session, chunks: readonly Uint8Array[]): string[] {
  const events: string[] = [];
  const driven = replay(
    session,
    (event, a, b, c) => events.push([event, show(a), b, c].join(" ")),
    (bytes) => events.push(`sent ${show(bytes)}`),
  );
  const core = make(driven.sink, session);
  driven.attach(core);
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
  events.push(`cancelKey ${show(core.cancelKey())}`, `restarts ${core.restarts}`);
  return events;
}
