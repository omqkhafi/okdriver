// One reference scenario: a pinned driver of conformance/, run as a process, through the fault proxy that
// feeds the recorder (ADR 080). Setup goes to the server directly and is not recorded.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { TraceScript } from "../../conformance/trace-script.ts";
import { Recorder } from "../../src/verify/recorder/index.ts";
import { startProxy } from "../fault-proxy/proxy.ts";
import { ROOT, type EngineName } from "./list.ts";

export interface Address {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly database: string;
}

/**
 * The chunks a proxy happened to read say nothing about the server or the driver, and `compare` ignores
 * them: a reference trace holds none, so that two captures are equal as text.
 */
export function withoutWrites(trace: string): string {
  return trace.replace(/^\{"c":.*$/gm, (line) => {
    const { w: _, ...rest } = JSON.parse(line) as Record<string, unknown>;
    return JSON.stringify(rest);
  });
}

/** Far above the time between two writes of one flight. */
const HOLD_MS = 30;

export async function referenceTrace(engine: EngineName, scenario: string, at: Address): Promise<string> {
  const recorder = new Recorder({ protocol: engine === "postgres" ? "postgres" : "mysql", values: true, source: "proxy" });
  const proxy = await startProxy({ target: at, record: () => recorder.connection(), holdClientMs: HOLD_MS });
  try {
    const script: TraceScript = { engine, scenario, host: proxy.host, port: proxy.port, direct: at };
    await promisify(execFile)("bun", [`${ROOT}conformance/traces.ts`, JSON.stringify(script)], { timeout: 60_000 });
    await proxy.drained();
    return withoutWrites(recorder.trace());
  } finally {
    await proxy.close();
  }
}
