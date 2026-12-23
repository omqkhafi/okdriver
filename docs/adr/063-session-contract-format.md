# 063. Session contract format: one JSON document per engine of session state, endpoint effects and samples

## Status

Proposed

Written in P2-T10. It decides the format and records what earlier studies and ADRs already say about session state. No driver implements it. Spec area: session contract.

## Context

What a driver may assume about a connection depends on settings it sends, settings the server reports, state it must track or refuse, and what a pooler between them changes. FS-06, FS-09b, FS-18, FS-19, FS-21 and FS-22 measured parts of this, and ADR 051, 057 and 058 decided parts. The findings live in prose, so no test can fail on a contradiction. P2-T13 (release and reset) and the engine adapters need them as data.

## Decision

1. **Format.** `spec/session-contract.schema.json` (`okdriver-session-contract/1`), in the schema subset of ADR 053. One document per engine: `spec/<engine>/session-contract/contract.json`, for `postgres`, `mysql` and `mariadb`. MySQL and MariaDB are separate documents (ADR 004, ADR 045), even where they say the same.
2. **Variables.** Each piece of state has roles (`startup`, `reported`, `tracked`, `refused`), how the server reports it, how decoding relates to it (`independent`, `pinned`, `none`) and its reset target (`startup-value`, `discarded`, `server-default`).
3. **Endpoints.** A pooler and a mode, with what it does across transactions, to cancel, to named statements, and to single variables (`startup`, `report`, `handover`). **Only measured effects are listed; anything not listed is unverified, never assumed.** A PostgreSQL document lists PgBouncer, Supavisor, PgDog and Odyssey in session, transaction and statement mode plus the direct endpoint, so that an unmeasured mode is stated and not forgotten.
4. **Samples** are cases whose facts are checked against the variables and the endpoint they name, so a sample cannot say what the contract does not.
5. **Values recorded here from the task and earlier decisions:**
   - MySQL and MariaDB set `character_set_results=utf8mb4` and `time_zone='+00:00'` after the login and read them back; `utf16`, `utf32`, `ucs2` and `latin1` result sets are refused.
   - PostgreSQL decoding reads none of `DateStyle`, `IntervalStyle` and `bytea_output`; the contract still records them.
   - Login evidence may only restrict (ADR 051). The driver surfaces the pooler and its mode, or `unknown`.
   - Supavisor cancel is `server-timeout-only`.
   - Keepalive on, a connect deadline, a ping on acquire after idle, no statement timeout by default. FS-22 proposes the values; `basis` says which were measured.
6. **Session defaults** (backlog CP-10) are typed: `searchPath`, `timezone`, `applicationName`. Each is one startup parameter, never part of the `options` string; `searchPath` is a list of quoted identifiers; a NUL byte is refused. What was sent is remembered as the reset target.
7. **Checks.** `tools/gen-session/check.ts`, run by `bun test` (and `bun run check:session`): the shape, then unique ids, references, pins against refusals, reset targets, the encoding examples, the pooler modes, sample facts, and that every source is a tracked file.

## Consequences

- P2-T13 has a list of what a release must restore or discard (`releaseNeeds`, `resetTarget`). The procedure is not defined here.
- A new measurement is one effect on one endpoint. Until then the endpoint says nothing about that pair.
- The format does not version behaviour. The Driver Contract (ADR 053) is separate; a behaviour there may cite a variable id.

## Not decided here

- **`client_encoding`.** The PostgreSQL document sends `UTF8` and refuses another reported value. No task or earlier ADR states it; it is added here because text is decoded as UTF-8. It waits for confirmation with this ADR.
- **`character_set_client` on the MySQL family.** It is not pinned, and FS-18 shows that `init_connect` can change it after the login, which changes how the server reads what the driver writes.
- What the driver does when the application changes a pinned value later, and how `TIMESTAMP` stays safe behind a proxy that reports nothing.
- `PAD_CHAR_TO_FULL_LENGTH`, which pads `CHAR` values and is not visible in a result.
- How session defaults are applied behind a pooler that refuses or drops a startup parameter. Only `DateStyle`, `IntervalStyle` and `bytea_output` were measured, not `search_path`.
- A SQLite session contract.

## Evidence

- `bun test tools/gen-session` checks the three documents and planted faults, each failing by name. This shows the documents are consistent, not that a driver or a pooler behaves as they say.
- The endpoint effects come from `research/fs-06/`, `research/fs-09b/`, `research/fs-19/` and `research/fs-21/`. Nothing was re-run.
- The `sessionDefaults` examples were sent once by hand as startup parameters to PostgreSQL 16.16 on a direct connection: `current_setting` returned the sent text for all of them, and `current_schemas` returned the listed names (`$user` as the user name). That script is not committed and CI does not run it.

## Basis

Roadmap row P2-T10; `spec/needs/2026-12-sibling-backlog.md` rows CP-10 and PS-01 to PS-05; ADR 051, 053, 057 and 058; FS-06, FS-09b, FS-18, FS-19, FS-21 and FS-22.
