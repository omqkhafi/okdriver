// Issues the commands of a recorded session against a core, whichever core that is. It imports none, so
// that a benchmark process can load one core only (bench/rules-5.json). Test and benchmark code.
import type { ByteAllocator, Bytes, RowMode, WireSink } from "../../../src/platform/contracts/index.ts";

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
