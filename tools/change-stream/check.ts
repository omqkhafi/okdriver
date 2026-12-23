// Checks a change-stream recording and the concern table (ADR 069): the shape from the schema first,
// then the rules a schema cannot express. The semantic rules run only on a document of the right shape.
import { validate, type Issue, type Json, type Reason } from "../schema/validate.ts";

export type ChangeStreamReason =
  | Reason
  | "event-outside-transaction"
  | "partial-transaction"
  | "commit-id-mismatch"
  | "start-not-acknowledged"
  | "duplicate-id"
  | "unknown-evidence"
  | "missing-evidence";

interface Event {
  kind: string;
  txn?: { id: string };
  resume?: object;
}
interface Recording {
  cases: { id: string; acknowledgeEvery: number; connections: { startPosition: object; events: Event[] }[] }[];
}
interface Concerns {
  concerns: { id: string; engines: Record<string, { basis: string; evidence: string[] }> }[];
}

type Add = (path: string, reason: ChangeStreamReason, message: string) => void;

function collect(run: (add: Add) => void): Issue<ChangeStreamReason>[] {
  const issues: Issue<ChangeStreamReason>[] = [];
  run((path, reason, message) => issues.push({ path, reason, message }));
  return issues;
}

/**
 * The rules for what a consumer received. Each connection holds whole transactions, and every
 * restart starts at the position the consumer last acknowledged, or at the first start position.
 */
export function checkRecording(schema: Json, document: Json): Issue<ChangeStreamReason>[] {
  const shape = validate(schema, document);
  if (shape.length > 0) return shape;
  return collect((add) => {
    (document as unknown as Recording).cases.forEach((c, ci) => {
      let commits = 0;
      let acknowledged = JSON.stringify(c.connections[0]?.startPosition);
      c.connections.forEach((connection, ni) => {
        const at = `/cases/${ci}/connections/${ni}`;
        if (JSON.stringify(connection.startPosition) !== acknowledged) {
          add(`${at}/startPosition`, "start-not-acknowledged", "a restart starts at the last acknowledged resume position");
        }
        let open: string | undefined;
        connection.events.forEach((event, ei) => {
          const path = `${at}/events/${ei}`;
          if (event.kind === "begin") {
            if (open !== undefined) add(path, "partial-transaction", `transaction ${open} has no commit`);
            open = event.txn?.id;
          } else if (event.kind === "commit") {
            if (open === undefined) add(path, "event-outside-transaction", "a commit without a begin");
            else if (event.txn?.id !== open) add(path, "commit-id-mismatch", `begin was ${open}`);
            open = undefined;
            commits++;
            if (commits % c.acknowledgeEvery === 0) acknowledged = JSON.stringify(event.resume);
          } else if (event.kind === "heartbeat") {
            if (open !== undefined) add(path, "partial-transaction", "a heartbeat inside a transaction");
          } else if (open === undefined) {
            add(path, "event-outside-transaction", `a ${event.kind} event outside begin and commit`);
          }
        });
        if (open !== undefined) add(`${at}/events`, "partial-transaction", `transaction ${open} has no commit`);
      });
    });
  });
}

/** `evidenceIds` are the ids of the records in spec/evidence. */
export function checkConcerns(schema: Json, document: Json, evidenceIds: ReadonlySet<string>): Issue<ChangeStreamReason>[] {
  const shape = validate(schema, document);
  if (shape.length > 0) return shape;
  return collect((add) => {
    const seen = new Set<string>();
    (document as unknown as Concerns).concerns.forEach((concern, i) => {
      if (seen.has(concern.id)) add(`/concerns/${i}/id`, "duplicate-id", `${concern.id} is used twice`);
      seen.add(concern.id);
      for (const [engine, rule] of Object.entries(concern.engines)) {
        const at = `/concerns/${i}/engines/${engine}`;
        for (const id of rule.evidence) {
          if (!evidenceIds.has(id)) add(`${at}/evidence`, "unknown-evidence", `no record ${id}`);
        }
        if ((rule.basis === "recorded" || rule.basis === "documented") && rule.evidence.length === 0) {
          add(`${at}/evidence`, "missing-evidence", `a ${rule.basis} rule names its record`);
        }
      }
    });
  });
}
