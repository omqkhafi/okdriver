# 061. Error taxonomy format: one schema, a data table per target, a generic resolver and generated mapping code

## Status
Proposed

Written in P2-T06. It decides a format and the first mapping tables. It adds no driver code, adopts no contract (ADR 044) and claims no engine support.

## Context
Roadmap section 5 fixes seven error fields: `class`, `phase`, `statementOutcome`, `transactionState`, `retry`, `vendor` and `redacted`. ADR 044 decision 10 lists three gaps: no phase for admission and queueing, no name for an abort after the request was sent, no class for data-conversion errors. ADR 057 carries the sibling needs ER-01 to ER-05, TX-05 and CP-05 into P2-T06 and P2-T09. FS-19, FS-22 and FS-23 add what a cancel, a dead peer and a service target can report. FS-01 wrote one mapper per engine by hand.

## Decision
1. **Format.** `spec/error-taxonomy.schema.json` (format `okdriver-errors/1`), in the subset of ADR 053, describes three kinds of document under `spec/errors/`: `taxonomy.json` (the additions with their sources, and the conditions a driver raises itself), `tables/<target>.json` (vendor code to fields) and `samples/<engine>.sample.json` (input and expected error). The enums in its `$defs` are the vocabulary; the generated types come from them.
2. **The additions to the seven fields.**

   | Addition | Form | Source |
   | --- | --- | --- |
   | Admission and queueing | phase `queue` | ADR 044 decision 10 |
   | Abort after send | class `cancelled`, `statementOutcome` `unknown`, never retried; also the aborted-and-detached caller | ADR 044 decision 10, FS-19, FS-23 |
   | Data conversion | class `data`: encoder refusals, integers beyond 2^53-1, charset refusals, and server data exceptions | ADR 044 decision 10, FS-23, FS-09b, ADR 059 |
   | PostgreSQL source location | `vendor.routine`, `vendor.file`, `vendor.line` | ER-01 |
   | Failing statement of a batch | `batchIndex` | ER-02, ADR 057 |
   | Replica-only failures | `replica`: `read-only`, `unlogged-relation`, `not-replayed`, `recovery-conflict` | ER-03 |
   | Retry classes | 40001 and 40P01 are `safe-in-new-transaction`; 57014 is `timeout` for the driver's own deadline or a statement timeout and `cancelled` for a caller | TX-05 |
   | Connect failures | `attempts`: host, port and cause for each; an empty list is refused | CP-05 |
   | Class read from text | `classSource`: `message-token` (D1, Durable Objects) or `message-text` (Turso) | FS-23 |

   ER-02's typed classification is three generated predicates over the fields: connection lost, retryable, outcome unknown.
3. **No server text by default (ER-04).** `message` is built from the target, the vendor code and the rule name, with or without an opt-in. By default the server's message, detail, hint and where are matched against and never copied, and a driver does not attach the raw error as `cause`. Two opt-ins carry them, each set per client or per call, the call winning:
   - `includeServerText` carries the primary message as `serverMessage`.
   - `includeServerDetail`, asked separately, carries `serverDetail`, `serverHint` and `serverWhere`, which can hold row values.

   An opt-in returns the server's text unchanged. **It may contain parameter values and row data**, and a caller treats it as sensitive: MySQL and MariaDB put values in the primary message. Bound values are not removed from it. An earlier draft replaced them by `[redacted]`: a short value blanked unrelated text, and a value the server reformatted or truncated stayed, so the result looked safe and was not. `redacted` is true when server text was withheld, whether or not that text held a value: the mapper cannot tell. A code token taken from a message is emitted only if a table knows it exactly.

   Object names are five further optional fields: `schema`, `table`, `column`, `constraint` and `dataType`. They are identifiers and need no opt-in. PostgreSQL sends them as separate ErrorResponse fields, and they are mapped. A table says `objectNames: server-field` or `message-text`; on a `message-text` target (MySQL, MariaDB, SQLite and the service targets) each rule lists in `namesInMessage` the names that only its English message states. Those are marked and not parsed, and any other name cannot be had.
4. **One resolver, tables as data.** `tools/gen-errors/resolve.ts` has no branch on a target name. A rule matches an exact code, an HTTP status, a part of the message or a code prefix; a numeric SQLite code falls back to its primary code; a service target adds its own rules to the SQLite rules, looked up by token. Variants change a rule by cancel reason, message part or endpoint role. An unlisted code is `internal` and never retried.
5. **Safety rules in the resolver.** Nothing that may have had effects (`unknown`, `applied`, `partially-applied`) is retried. A request that was not sent is `not-sent`. `safe` inside a transaction becomes `safe-in-new-transaction`. A server rejection is `rejected-effects-possible`, or `rejected-no-effects` when it happened at prepare or bind.
6. **Dead peer (FS-22).** Two conditions settle every waiter with class `connection`: the statement in flight (`unknown`, never retried) and the waiter that was never sent (`not-sent`, `safe`).
7. **Cancel (FS-19).** `cancel()` reports `canceled` or `completed`, never a promise. A table states the cancel capability: `server-request` (PostgreSQL), `server-timeout-only` (PostgreSQL behind Supavisor, Turso), `local-only` (D1, libSQL), `none` (SQLite, Durable Objects). MySQL and MariaDB state none: no study ran their cancel.
8. **Generation.** `bun run gen:errors` writes `tools/gen-errors/generated/errors.ts` (types, tables, one mapper per target), `errors.test.ts` and `spec/errors/errors.md`. A test under `bun test` fails when a committed file differs from the output.
9. **Each rule states how it is known.** `observed` (in a study under `research/`), `documented` (by the engine, not run here) or `expected` (not confirmed).

## Consequences
- P2-T09 takes the field set and the tables from here; the generated file is a skeleton to build from, not the driver.
- By default users see the code and the condition name, not the server's sentence.
- Carried server text is not safe to log. It is returned as the server sent it and may contain parameter values and row data. Only the default, which carries none, is free of them.
- Outside PostgreSQL the name fields stay empty until a parser is decided. The `namesInMessage` lists are not verified against a server.
- A new code is one row. A new field or value is a schema change, and a breaking one raises the format number.
- Replica conditions that rest on message text break when the server rewords it, and need an English `lc_messages`.

## Evidence
- `bun test tools/gen-errors`: the documents pass the schema and the semantic rules, planted faults fail by name, hand-written samples for eight targets equal the resolver's output, planted values appear in no mapped error that did not ask for server text, and the generated files equal the regenerated output.
- This shows that the tables and the resolver agree with the samples. No server was run: it is not evidence that a code, a message or a routine behaves as a `documented` or `expected` rule says.

## Basis
Roadmap section 5 and row P2-T06; ADR 034, 044, 046, 049, 053, 054, 057, 059; FS-01, FS-09b, FS-19, FS-22, FS-23.
