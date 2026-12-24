// The conversation of each connection as message types and the transaction status, from the wire recorder
// (ADR 079): neither the driver's reader nor the scripted server's. It keeps no query text, parameter or
// cell.
import type { TransportFactory } from "../../src/platform/contracts/index.ts";
import { parseTrace, Recorder, type Protocol, type TraceLine } from "../../src/verify/recorder/index.ts";

export type { Protocol };

export interface Conversation {
  readonly up: string[];
  readonly down: string[];
}

/** What of a message the scripted servers are compared by. */
function said(line: TraceLine): string {
  if (line.lost !== undefined) return `lost ${line.lost}`;
  const { m } = line;
  if (m === "ReadyForQuery") return `${m} ${String(line.status)}`;
  if (m === "ErrorResponse" || m === "NoticeResponse") return `${m} ${String(line.code)}`;
  // The MySQL family's status flags: bit 0 says that a transaction is open.
  if (m === "Ok" || m === "EndOfRows") return `${m} ${(line.status as number) & 1 ? "T" : "I"}`;
  if (m === "Err") return `${m} ${String(line.errno)}`;
  if (m === "ColumnCount") return `${m} ${String(line.columns)}`;
  return m!;
}

/** `inner`, with every connection also recorded. `conversations` is filled by the returned `read`. */
export function tapped(protocol: Protocol, inner: TransportFactory): { transport: TransportFactory; read(): Conversation[] } {
  const recorder = new Recorder({ protocol });
  return {
    transport: recorder.wrap(inner),
    read() {
      const out: Conversation[] = [];
      for (const line of parseTrace(recorder.trace()).lines) {
        const conversation = (out[line.c] ??= { up: [], down: [] });
        const side = line.d === ">" ? conversation.up : conversation.down;
        // A run of rows is one line: said once for each.
        for (let i = 0; i < (line.n ?? 1); i++) side.push(said(line));
      }
      return out;
    },
  };
}
