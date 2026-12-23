import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readJson } from "../schema/meta.ts";
import { checkSchema, formatIssue, type Issue, type Json } from "../schema/validate.ts";
import { checkConcerns, checkRecording, type ChangeStreamReason } from "./check.ts";

const ROOT = resolve(import.meta.dir, "../..");
const DIR = join(ROOT, "spec/change-stream");
const SCHEMA = readJson(join(DIR, "change-stream.schema.json"));
const CONCERNS_SCHEMA = readJson(join(DIR, "concerns.schema.json"));
const SAMPLES = readdirSync(join(DIR, "samples")).filter((name) => name.endsWith(".json")).sort();
const EVIDENCE = new Set(readdirSync(join(ROOT, "spec/evidence")).map((name) => name.replace(/\.json$/, "")));

type Doc = { [key: string]: any }; // test documents are edited freely, then checked
const sample = (name: string): Doc => structuredClone(readJson(join(DIR, "samples", name))) as Doc;
const text = (issues: Issue<ChangeStreamReason>[]) => issues.map((i) => formatIssue(i));
const reasons = (doc: Doc) => checkRecording(SCHEMA, doc as Json).map((i) => i.reason);
const rejected = (doc: Doc) => expect(reasons(doc)).toEqual(["any-of-mismatch"]);
const connection = (doc: Doc, id: string, n = 0): Doc => doc.cases.find((c: Doc) => c.id === id).connections[n];
const eventOf = (doc: Doc, kind: string): Doc => connection(doc, "clean").events.find((e: Doc) => e.kind === kind);

describe("the schemas", () => {
  test("are schemas the checker accepts", () => {
    expect(checkSchema(SCHEMA).map((i) => formatIssue(i))).toEqual([]);
    expect(checkSchema(CONCERNS_SCHEMA).map((i) => formatIssue(i))).toEqual([]);
  });

  test("the three engines share the core fields of every event kind", () => {
    const defs = (SCHEMA as Doc).$defs;
    for (const kind of ["Begin", "Commit", "Insert", "Update", "Delete", "Relation", "Heartbeat", "SnapshotStart", "SnapshotRow", "SnapshotEnd"]) {
      const names = ["postgres", "mysql", "mariadb"].map((engine) => Object.keys(defs[engine + kind].properties).sort());
      expect(names[1]).toEqual(names[0]!);
      expect(names[2]).toEqual(names[0]!);
    }
  });

  test("no position type is shared and none is an opaque token", () => {
    const defs = (SCHEMA as Doc).$defs;
    const positions = Object.keys(defs).filter((name) => name.endsWith("Position"));
    expect(positions.length).toBe(6);
    for (const name of positions) expect(Object.keys(defs[name].properties)).toContain("engine");
  });
});

describe("what the FS-11 readers delivered", () => {
  test("there is a recording for each server", () => {
    expect(SAMPLES).toEqual(["mariadb1011.sample.json", "mariadb118.sample.json", "mysql97.sample.json", "pg19.sample.json"]);
  });

  for (const name of SAMPLES) {
    test(`${name} is valid`, () => {
      expect(text(checkRecording(SCHEMA, sample(name) as Json))).toEqual([]);
    });
  }

  for (const name of ["pg19.sample.json", "mysql97.sample.json", "mariadb118.sample.json"]) {
    test(`${name} holds a cut in every transaction state, and a late acknowledgement redelivers`, () => {
      const doc = sample(name);
      const states = doc.cases.flatMap((c: Doc) => c.connections.map((n: Doc) => n.cutState)).filter(Boolean);
      expect([...new Set(states)].sort()).toEqual(["after-commit", "before-commit", "between", "mid-txn"]);
      const commits = (n: Doc): string[] => n.events.filter((e: Doc) => e.kind === "commit").map((e: Doc) => e.txn.id);
      const [first, second] = doc.cases.find((c: Doc) => c.id === "cut-with-late-acknowledgement").connections;
      expect(commits(second).filter((id) => commits(first).includes(id)).length).toBeGreaterThan(0);
      const [cut, resumed] = doc.cases.find((c: Doc) => c.id === "cut-mid-transaction").connections;
      expect(commits(resumed).filter((id) => commits(cut).includes(id))).toEqual([]);
    });
  }

  for (const name of SAMPLES) {
    test(`${name}: the stream resumes from an acknowledged heartbeat, and from the end of a snapshot`, () => {
      const doc = sample(name);
      const [idle, resumed] = doc.cases.find((c: Doc) => c.id === "idle-acknowledged-heartbeat").connections;
      expect(idle.events.filter((e: Doc) => e.kind === "heartbeat").map((e: Doc) => e.resume)).toContainEqual(resumed.startPosition);
      expect(resumed.events.filter((e: Doc) => e.kind === "commit").length).toBe(1);

      const [snapshot, stream] = doc.cases.find((c: Doc) => c.id === "snapshot-then-stream").connections;
      expect(snapshot.events.map((e: Doc) => e.kind)).toEqual(["snapshot-start", "snapshot-row", "snapshot-row", "snapshot-end"]);
      expect(stream.startPosition).toEqual(snapshot.events.at(-1).resume);
      // the row committed between the snapshot point and the read is in the stream and not in the snapshot
      const ids = (events: Doc[]) => events.flatMap((e) => (e.after ? [e.after[0].v] : []));
      expect(ids(snapshot.events)).toEqual(["1", "2"]);
      expect(ids(stream.events)).toEqual(["3"]);
    });
  }

  test("PostgreSQL delivers unchanged and absent values, and MariaDB 10.11 no column names", () => {
    const values = JSON.stringify(sample("pg19.sample.json"));
    expect(values).toContain('{"t":"unchanged"}');
    expect(values).toContain('{"t":"absent"}');
    // a snapshot is read by a query, which names its columns; the claim is about what the binlog sends
    const binlog = sample("mariadb1011.sample.json").cases.flatMap((c: Doc) => c.connections.flatMap((n: Doc) => n.events)).filter((e: Doc) => e.kind !== "snapshot-row");
    expect(JSON.stringify(binlog)).not.toContain('"columns"');
  });
});

describe("planted faults in a recording are refused", () => {
  test("a generic resume token", () => {
    const doc = sample("pg19.sample.json");
    eventOf(doc, "commit").resume = { token: "opaque" };
    rejected(doc);
  });

  test("a MySQL position kept as file and offset, without the GTID set", () => {
    const doc = sample("mysql97.sample.json");
    delete eventOf(doc, "commit").resume.gtidSet;
    rejected(doc);
  });

  test("an event position used to resume", () => {
    const doc = sample("mariadb118.sample.json");
    const commit = eventOf(doc, "commit");
    commit.resume = commit.pos;
    rejected(doc);
  });

  test("a position of another engine", () => {
    const doc = sample("mysql97.sample.json");
    eventOf(doc, "commit").resume = { engine: "postgres", lsn: "0/1" };
    rejected(doc);
  });

  test("an unchanged value from a binlog, and a PostgreSQL relation without columns", () => {
    const binlog = sample("mysql97.sample.json");
    eventOf(binlog, "insert").after[0] = { t: "unchanged" };
    rejected(binlog);
    const pg = sample("pg19.sample.json");
    delete eventOf(pg, "relation").columns;
    rejected(pg);
  });

  test("a transaction delivered in part", () => {
    const doc = sample("pg19.sample.json");
    const events: Doc[] = connection(doc, "clean").events;
    events.splice(events.findIndex((e) => e.kind === "commit"), 1);
    expect(reasons(doc)).toContain("partial-transaction");
  });

  test("a commit of another transaction, and a row outside one", () => {
    const doc = sample("mariadb118.sample.json");
    eventOf(doc, "commit").txn.id = "0-1-999";
    expect(reasons(doc)).toContain("commit-id-mismatch");
    const loose = sample("mariadb118.sample.json");
    const events: Doc[] = connection(loose, "clean").events;
    events.splice(events.findIndex((e) => e.kind === "begin"), 1);
    expect(reasons(loose)).toContain("event-outside-transaction");
  });

  test("a heartbeat without a position, or with one the stream has not reached", () => {
    const bare = sample("pg19.sample.json");
    delete eventOf(bare, "heartbeat").resume;
    rejected(bare);
    for (const [name, field, value] of [["pg19.sample.json", "lsn", "F/0"], ["mysql97.sample.json", "gtidSet", ""], ["mariadb118.sample.json", "gtids", "0-1-999"]] as const) {
      const doc = sample(name);
      connection(doc, "idle-acknowledged-heartbeat").events.findLast((e: Doc) => e.kind === "heartbeat").resume[field] = value;
      expect(reasons(doc)).toContain("heartbeat-position");
    }
  });

  test("a snapshot without its end, resumed from a row, or mixed with the stream", () => {
    const events = (doc: Doc): Doc[] => connection(doc, "snapshot-then-stream").events;
    const open = sample("mysql97.sample.json");
    events(open).pop();
    expect(reasons(open)).toContain("snapshot-order");
    const early = sample("pg19.sample.json");
    events(early)[1]!.resume = events(early)[3]!.resume;
    rejected(early);
    const mixed = sample("mariadb118.sample.json");
    events(mixed).splice(2, 0, structuredClone(connection(mixed, "snapshot-then-stream", 1).events[0]));
    expect(reasons(mixed)).toContain("snapshot-order");
    const unbound = sample("pg19.sample.json");
    connection(unbound, "snapshot-then-stream", 1).startPosition = { engine: "postgres", lsn: "0/1" };
    expect(reasons(unbound)).toEqual(["start-not-acknowledged"]);
  });

  test("a restart from a position that was not acknowledged", () => {
    const doc = sample("pg19.sample.json");
    connection(doc, "cut-mid-transaction", 1).startPosition = { engine: "postgres", lsn: "0/1" };
    expect(reasons(doc)).toEqual(["start-not-acknowledged"]);
  });
});

describe("the concern table", () => {
  const concerns = () => structuredClone(readJson(join(DIR, "concerns.json"))) as Doc;

  test("is valid, and every record it names exists", () => {
    expect(text(checkConcerns(CONCERNS_SCHEMA, concerns() as Json, EVIDENCE))).toEqual([]);
  });

  test("states every concern of the task for every engine", () => {
    const ids = concerns().concerns.map((c: Doc) => c.id);
    for (const id of ["event-shape", "ordering", "transaction-boundaries", "delivery-guarantee", "acknowledgement", "restart", "retention-risk", "schema-changes", "position", "connection-loss", "position-unavailable", "slow-reader"]) {
      expect(ids).toContain(id);
    }
  });

  test("answers every row of the roadmap table exactly once", () => {
    const table = readFileSync(join(DIR, "section-5-table.md"), "utf8");
    const rows = table.split("\n").filter((line) => line.startsWith("| ")).map((line) => line.split("|")[1]!.trim()).slice(2);
    expect(rows.length).toBe(13);
    expect(concerns().concerns.map((c: Doc) => c.roadmap).filter(Boolean)).toEqual(rows);
  });

  test("planted faults: a missing engine, an unknown record, a claim without one", () => {
    const missing = concerns();
    delete missing.concerns[0].engines.mariadb;
    expect(checkConcerns(CONCERNS_SCHEMA, missing as Json, EVIDENCE).map((i) => i.reason)).toEqual(["missing-required"]);
    const unknown = concerns();
    unknown.concerns[0].engines.mysql.evidence = ["EV-9999"];
    expect(checkConcerns(CONCERNS_SCHEMA, unknown as Json, EVIDENCE).map((i) => i.reason)).toEqual(["unknown-evidence"]);
    const bare = concerns();
    bare.concerns[0].engines.mysql.evidence = [];
    expect(checkConcerns(CONCERNS_SCHEMA, bare as Json, EVIDENCE).map((i) => i.reason)).toEqual(["missing-evidence"]);
  });
});
