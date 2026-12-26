// Records one scenario again and holds it against the trace in the repository (ADR 080). It never writes.
import { existsSync, readFileSync } from "node:fs";
import type { WireEngine } from "../../src/platform/contracts/index.ts";
import { compare, type Difference } from "../../src/verify/recorder/index.ts";
import { file, type Scenario, type Server } from "./list.ts";
import { ownTrace } from "./own.ts";
import { referenceTrace, type Address } from "./reference.ts";

export async function record(scenario: Scenario, at: Address, engine?: WireEngine): Promise<string> {
  const trace = scenario.kind === "reference" ? await referenceTrace(scenario.engine, scenario.name, at) : await ownTrace(engine!, scenario.name, at);
  // What could not be read could hide any difference.
  if (/"lost":"/.test(trace)) throw new Error("the recorder gave a connection up");
  return trace;
}

const shown = (value: unknown): string => JSON.stringify(value) ?? "nothing";

export function described(d: Difference): string {
  const place = d.connection === undefined ? "header" : `connection ${d.connection}${d.direction === undefined ? "" : `, ${d.direction === ">" ? "client" : "server"} message ${d.index} (${d.message})`}`;
  return `${place}: ${d.field}: the repository has ${shown(d.a)}, the server now gives ${shown(d.b)}`;
}

/** Undefined where a recording agrees with the repository; else the target, the scenario and the first difference. */
export function disagreement(server: Server, scenario: Scenario, trace: string, root?: string): string | undefined {
  const at = file(server, scenario.name, root);
  if (!existsSync(at)) return `${server.id} ${scenario.name}: the repository has no trace`;
  const difference = compare(readFileSync(at, "utf8"), trace);
  return difference === undefined ? undefined : `${server.id} ${scenario.name}: ${described(difference)}`;
}
