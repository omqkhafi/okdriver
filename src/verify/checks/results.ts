// Rows, parameters, errors, messages.
import { settled, show, sleep, type Check } from "../harness.ts";

const ALL = ["postgres", "mysql", "mariadb", "sqlite"] as const;
const WIRE = ["postgres", "mysql", "mariadb"] as const;
const THREE = "select 1 as a, 'x' as b, null as c";

const text = (cell: unknown): unknown => (cell instanceof Uint8Array ? new TextDecoder().decode(cell) : cell);

export const RESULT_CHECKS: readonly Check[] = [
  {
    id: "result-modes.default-row-plain-object",
    engines: ALL,
    async run(t) {
      const pool = await t.open();
      const row = (await t.answers(pool.query(THREE), "the query")).rows[0] as Record<string, unknown>;
      const proto = row === null || typeof row !== "object" || Array.isArray(row) ? undefined : Object.getPrototypeOf(row);
      t.ok(proto === Object.prototype || proto === null, "a plain object row", row);
      t.same([Number(row["a"]), row["b"], row["c"]], [1, "x", null], "the columns a, b, c to be");
      if (!t.offers("array-rows")) return;
      const cells = (await t.answers(pool.query("select 1 as a, 'x' as b", [], { rows: "array" }), "the query")).rows[0];
      t.ok(Array.isArray(cells), "an array row in array mode", cells);
      const [a, b] = cells as unknown[];
      t.same([Number(a), b], [1, "x"], "the same values by position,");
    },
  },
  {
    id: "result-modes.raw-cells",
    engines: ALL,
    needs: ["raw-rows"],
    async run(t) {
      const pool = await t.open();
      const result = await t.answers(pool.query(THREE, [], { rows: "raw" }), "the query");
      const cells = result.rows[0] as unknown[];
      t.ok(Array.isArray(cells) && cells.slice(0, 2).every((c) => typeof c === "string" || c instanceof Uint8Array), "cells of text or bytes", cells);
      t.same(cells.map(text), ["1", "x", null], "the server's text,");
      const fields = result.fields ?? [];
      t.ok(fields.length === 3 && fields.every((f) => f.typeId !== undefined && (f.format === "text" || f.format === "binary")), "a type id and a format on every field", fields);
    },
  },
  {
    id: "result-modes.cut-result-fails",
    engines: WIRE,
    async run(t) {
      const relay = await t.relay();
      const pool = await t.open({}, relay.target);
      await t.answers(pool.query("select 1"), "the first query");
      relay.cutAfter(20_000);
      const many = t.engine === "postgres" ? "select repeat('x', 1000) as v from generate_series(1, 200)" : "select repeat('x', 1000) as v from information_schema.columns limit 200";
      const got = await settled(pool.query(many), 8000);
      t.ok(got.state === "rejected", "the call whose connection was cut mid-result fails", got.state === "resolved" ? `it resolved with ${got.value.rows.length} rows` : "still pending");
    },
  },
  {
    id: "parameters.bound-not-interpolated",
    engines: ["postgres"],
    unseen: { sqlite: "an in-process engine shows no one the SQL text it was given, and a correctly quoted value reads the same as a bound one" },
    needs: ["parameters"],
    async run(t) {
      const pool = await t.open();
      const value = "okd-marker '; drop table x; --";
      const running = pool.query("select $1::text as s, pg_sleep(1.5) /* okd-probe */", [value]);
      const early = settled(running, 8000);
      let sql: unknown;
      for (let i = 0; i < 100 && sql === undefined; i++) {
        await sleep(20);
        sql = (await t.monitor.run("select query from pg_stat_activity where query like '%okd-probe%' and pid <> pg_backend_pid() and state = 'active'"))[0]?.[0];
      }
      const answer = await t.answers(Promise.resolve(early), "the query");
      if (answer.state === "rejected") throw answer.error;
      t.ok(answer.state === "resolved", "the query answers", "still pending");
      t.ok(typeof sql === "string" && sql.includes("$1") && !sql.includes("okd-marker"), "the server's statement text holds $1 and not the value", sql ?? "no statement was seen");
      if (answer.state === "resolved") t.same(t.cell(answer.value), value, "the value back as");
    },
  },
  {
    id: "errors.typed-and-no-server-text",
    engines: ALL,
    policy: "the error fields are OKDriver's, and so is keeping the server's text and the cause out by default (ADR 061)",
    async run(t) {
      const pool = await t.open();
      const failure = await t.fails(pool.query("select okd_secret_value"), "a query of a missing column");
      const absent = (["class", "phase", "statementOutcome", "transactionState", "retry"] as const).filter((k) => typeof failure[k] !== "string");
      const wrong = [
        ...(absent.length === 0 ? [] : [`no ${absent.join(", ")}`]),
        ...(failure.message.includes("okd_secret_value") ? [`the message holds server text: ${failure.message}`] : []),
        ...(failure.hasCause ? ["it has a cause"] : []),
      ];
      t.ok(wrong.length === 0, "a class, phase, statement outcome, transaction state and retry advice, no server text and no cause", wrong.join("; "));
    },
  },
  {
    id: "connection.message-size-bound",
    engines: WIRE,
    needs: ["max-message-bytes"],
    policy: "a bound on one server message, typed, is OKDriver's (ADR 068)",
    async run(t) {
      const pool = await t.open({ maxMessageBytes: 1 << 20 });
      const before = await t.sessionId(pool);
      const failure = await t.fails(pool.query("select repeat('x', 2000000) as v"), "a row over the limit of 1 MiB");
      t.ok(failure.class !== undefined && failure.statementOutcome === "unknown", "a typed failure with statement outcome unknown", show(failure));
      const after = await t.sessionId(pool);
      t.ok(after !== before, "the connection is not used again", `session ${after} answered again`);
    },
  },
];
