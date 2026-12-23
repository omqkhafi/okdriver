// Feeds one byte stream to the hand-written MySQL-family core and to the generated one and writes down
// everything each tells its sink. Commands are issued as they were recorded: one at a time, each after
// the answer to the one before. Test and benchmark code.
import { MysqlFamilyCore } from "../../../src/engines/mysql-family/core.ts";
import { seal } from "../../../src/platform/credentials.ts";
import type { ByteAllocator, Bytes, RowMode, SealedCredentials, WireSink } from "../../../src/platform/contracts/index.ts";
import { allocator, show } from "./drive.ts";
import { GeneratedMysqlCore } from "./mysql-core.ts";

/** A command of a recording: a statement with its row mode, or the reset of a release. */
export type Step = { readonly sql: string; readonly mode: RowMode } | { readonly reset: true };
export interface Session {
  readonly database: string | null;
  readonly collation: number;
  readonly steps: readonly Step[];
}

export interface Receiver {
  receive(buf: Bytes, start: number, end: number): void;
  query(sql: string, params: readonly never[], mode: RowMode): Bytes;
  release(reset: "all", rollback: boolean): readonly Bytes[];
  cancelKey(): unknown;
  readonly restarts: number;
}
export type Make = (sink: WireSink, session: Session, bytes?: ByteAllocator) => Receiver;

const credentials = (database: string | null): SealedCredentials => seal({ user: "okd", ...(database === null ? {} : { database }) });

export const hand: Make = (sink, session, bytes = allocator) => new MysqlFamilyCore(sink, bytes, credentials(session.database), { collation: session.collation });
export const generatedWith = (Core: typeof GeneratedMysqlCore): Make => (sink, session, bytes = allocator) => new Core(sink, bytes, credentials(session.database), { collation: session.collation });
export const generated: Make = generatedWith(GeneratedMysqlCore);

/**
 * A sink that sends the next recorded command when the one before it is answered. `core` is set after
 * the core is built. A reset is answered by its last command only.
 */
export function replay(session: Session, on: (event: string, a: unknown, b?: unknown, c?: unknown) => void, sent: (bytes: Uint8Array) => void): { sink: WireSink; attach(core: Receiver): void } {
  let core!: Receiver;
  let next = 0;
  let waiting = 0;
  const issue = (): void => {
    const step = session.steps[next++];
    if (step === undefined) return;
    if ("reset" in step) {
      const commands = core.release("all", false);
      waiting = commands.length;
      for (const bytes of commands) sent(bytes);
    } else {
      waiting = 1;
      sent(core.query(step.sql, [], step.mode));
    }
  };
  const answered = (): void => {
    if (--waiting <= 0) issue();
  };
  const sink: WireSink = {
    reply: (bytes) => sent(bytes),
    loggedIn: (info, tx) => {
      on("loggedIn", info, tx);
      issue();
    },
    result: (result, tx) => {
      on("result", result, tx);
      answered();
    },
    failure: (error, tx, fatal) => {
      on("failure", error, tx, fatal);
      if (!fatal) answered();
    },
  };
  return { sink, attach: (c) => (core = c) };
}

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
