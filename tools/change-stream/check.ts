// Checks a change-stream recording and the concern table (ADR 069): the shape from the schema first,
// then the rules a schema cannot express. The semantic rules run only on a document of the right shape.
import { validate, type Issue, type Json, type Reason } from "../schema/validate.ts";

export type ChangeStreamReason =
  | Reason
  | "event-outside-transaction"
  | "partial-transaction"
  | "commit-id-mismatch"
  | "start-not-acknowledged"
  | "heartbeat-position"
  | "snapshot-order"
  | "duplicate-id"
  | "unknown-evidence"
  | "missing-evidence";

interface Event {
  kind: string;
  txn?: { id: string };
  pos: { lsn?: string };
  resume?: Position;
  table?: object;
  tables?: object[];
}
interface Position {
  lsn?: string;
  gtidSet?: string;
  gtids?: string;
}
interface Recording {
  cases: { id: string; acknowledgeEvery: number; connections: { startPosition?: Position; end: string; events: Event[] }[] }[];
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

/** What a position holds apart from the binlog file and offset, which are only information. */
const held = (p: Position | undefined): string => JSON.stringify([p?.lsn, p?.gtidSet, p?.gtids]);

/**
 * The rules for what a consumer received. Each connection holds whole transactions. Every restart starts
 * at the position the consumer last acknowledged, or at the first start position: the resume position of
 * a commit, of a snapshot-end, or of a heartbeat delivered while nothing before it was unacknowledged.
 * A snapshot is one connection's first events, start, rows, end, and has a position only at its end.
 */
export function checkRecording(schema: Json, document: Json): Issue<ChangeStreamReason>[] {
  const shape = validate(schema, document);
  if (shape.length > 0) return shape;
  return collect((add) => {
    (document as unknown as Recording).cases.forEach((c, ci) => {
      let commits = 0;
      let pending = false; // a commit that is not acknowledged yet
      let acknowledged = JSON.stringify(c.connections[0]?.startPosition);
      const beats = new Set<string>(); // heartbeat positions the consumer may have acknowledged since
      c.connections.forEach((connection, ni) => {
        const at = `/cases/${ci}/connections/${ni}`;
        const takesSnapshot = connection.events[0]?.kind === "snapshot-start";
        const start = JSON.stringify(connection.startPosition);
        if (takesSnapshot) {
          if (connection.startPosition !== undefined) add(`${at}/startPosition`, "snapshot-order", "a snapshot has no start position");
        } else if (start === undefined || (start !== acknowledged && !beats.has(start))) {
          add(`${at}/startPosition`, "start-not-acknowledged", "a restart starts at the last acknowledged resume position");
        } else {
          acknowledged = start;
        }
        beats.clear();
        pending = false;
        let open: string | undefined;
        let tables: Set<string> | undefined; // set while a snapshot is open
        let last = connection.startPosition;
        connection.events.forEach((event, ei) => {
          const path = `${at}/events/${ei}`;
          if (event.kind === "snapshot-start") {
            if (ei !== 0) add(path, "snapshot-order", "a snapshot comes before the stream");
            tables = new Set(event.tables!.map((t) => JSON.stringify(t)));
          } else if (event.kind === "snapshot-row") {
            if (!tables?.has(JSON.stringify(event.table))) add(path, "snapshot-order", "a row of no open snapshot of its table");
          } else if (event.kind === "snapshot-end") {
            if (tables === undefined) add(path, "snapshot-order", "an end without a start");
            tables = undefined;
            last = event.resume;
            acknowledged = JSON.stringify(event.resume);
          } else if (tables !== undefined) {
            add(path, "snapshot-order", `a ${event.kind} event inside a snapshot`);
          } else if (event.kind === "begin") {
            if (open !== undefined) add(path, "partial-transaction", `transaction ${open} has no commit`);
            open = event.txn?.id;
          } else if (event.kind === "commit") {
            if (open === undefined) add(path, "event-outside-transaction", "a commit without a begin");
            else if (event.txn?.id !== open) add(path, "commit-id-mismatch", `begin was ${open}`);
            open = undefined;
            last = event.resume;
            commits++;
            pending = commits % c.acknowledgeEvery !== 0;
            if (!pending) {
              acknowledged = JSON.stringify(event.resume);
              beats.clear();
            }
          } else if (event.kind === "heartbeat") {
            if (open !== undefined) add(path, "partial-transaction", "a heartbeat inside a transaction");
            // PostgreSQL: the keepalive's own LSN. A binlog heartbeat names no GTID, so it repeats the last one.
            const expected: Position | undefined = event.resume?.lsn !== undefined ? (event.pos as Position) : last;
            if (held(event.resume) !== held(expected)) add(`${path}/resume`, "heartbeat-position", "not the position the stream has reached");
            if (!pending) beats.add(JSON.stringify(event.resume));
          } else if (open === undefined) {
            add(path, "event-outside-transaction", `a ${event.kind} event outside begin and commit`);
          }
        });
        if (open !== undefined) add(`${at}/events`, "partial-transaction", `transaction ${open} has no commit`);
        // a cut snapshot is discarded and taken again; a connection the consumer stopped finished it
        if (tables !== undefined && connection.end !== "cut") add(`${at}/events`, "snapshot-order", "a snapshot without its end");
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
