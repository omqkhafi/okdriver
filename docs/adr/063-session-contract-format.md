# 063. Session contract format: one JSON document per engine of session state, endpoint effects and samples

## Status

Accepted

Accepted at the stage 3 exit gate: the four documents are checked in CI, and the MySQL and MariaDB pins are read back on real servers [V EV-0239]. This confirms the `client_encoding` item under "Not decided here".

Written in P2-T10. It decides the format and records what earlier studies and ADRs already say about session state. No driver implements it. Spec area: session contract.

## Context

What a driver may assume about a connection depends on settings it sends, settings the server reports, state it must track or refuse, and what a pooler between them changes. FS-06, FS-09b, FS-18, FS-19, FS-21 and FS-22 measured parts of this, and ADR 051, 057 and 058 decided parts. The findings live in prose, so no test can fail on a contradiction. P2-T13 (release and reset) and the engine adapters need them as data.

## Decision

1. **Format.** `spec/session-contract.schema.json` (`okdriver-session-contract/1`), in the schema subset of ADR 053. One document per engine: `spec/<engine>/session-contract/contract.json`, for `postgres`, `mysql`, `mariadb` and `sqlite`. MySQL and MariaDB are separate documents (ADR 004, ADR 045), even where they say the same.
2. **Variables.** Each piece of state has roles (`startup`, `reported`, `tracked`, `refused`), how the server reports it, how decoding relates to it (`independent`, `pinned`, `none`) and its reset target (`startup-value`, `discarded`, `server-default`).
3. **Endpoints.** A pooler and a mode, with what it does across transactions, to cancel, to named statements, and to single variables (`startup`, `report`, `handover`). **Only measured effects are listed; anything not listed is unverified, never assumed.** A PostgreSQL document lists PgBouncer, Supavisor, PgDog and Odyssey in session, transaction and statement mode plus the direct endpoint, so that an unmeasured mode is stated and not forgotten.
4. **Samples** are cases whose facts are checked against the variables and the endpoint they name, so a sample cannot say what the contract does not.
5. **Values recorded here from the task and earlier decisions:**
   - MySQL and MariaDB send `SET NAMES utf8mb4` after the login, which sets `character_set_client`, `character_set_connection` and `character_set_results` together, and set `time_zone='+00:00'`. Both run after `init_connect`, which FS-18 shows can leave `gbk` in force. All four are read back; `utf16`, `utf32`, `ucs2` and `latin1` are refused. No collation is named, so `collation_connection` is the server's default for `utf8mb4`. `connect.statement` names the shared statement.
   - PostgreSQL decoding reads none of `DateStyle`, `IntervalStyle` and `bytea_output`; the contract still records them.
   - Login evidence may only restrict (ADR 051). The driver surfaces the pooler and its mode, or `unknown`.
   - Supavisor cancel is `server-timeout-only`.
   - Keepalive on, a connect deadline, a ping on acquire after idle, no statement timeout by default. FS-22 proposes the values; `basis` says which were measured.
   - SQLite (ADR 046) sets `busy_timeout`, `synchronous` and `foreign_keys` at open on each connection, in that order, and reads each back. It reads `sqlite_version()` and refuses a library below the floor of decision 12. It refuses extension loading without an opt-in, and tracks transactions, statements and iterators. It has one direct endpoint and no pooler mode. The bindings are `bun:sqlite`, `node:sqlite` and, optionally, `better-sqlite3`.
   - The SQLite pragma values, which ADR 046 leaves to the engine specification (decided 2026-12-23, edited here in P2-T13; no study compared values):
     - `busy_timeout=5000` and `foreign_keys=1`, per connection;
     - `synchronous=2` (FULL) by default, `1` (NORMAL) only as an explicit opt-in;
     - `journal_mode` is **not set by default**. It is a persistent property of the database file, and WAL does not work on a network file system (<https://www.sqlite.org/wal.html>). WAL only as an explicit opt-in, set after `busy_timeout`. Not setting it departs from ADR 046 decision 6; ADR 064 decision 8 records that.
6. **Session defaults** (backlog CP-10) are typed: `searchPath`, `timezone`, `applicationName`. Each is one startup parameter, never part of the `options` string; `searchPath` is a list of quoted identifiers; a NUL byte is refused. What was sent is remembered as the reset target.
7. **Checks.** `tools/gen-session/check.ts`, run by `bun test` (and `bun run check:session`): the shape, then unique ids, references, pins against refusals, reset targets, the encoding examples, the pooler modes, sample facts, and that every source is a tracked file.

## Consequences

- P2-T13 has a list of what a release must restore or discard (`releaseNeeds`, `resetTarget`). The procedure is not defined here.
- A new measurement is one effect on one endpoint. Until then the endpoint says nothing about that pair.
- The format does not version behaviour. The Driver Contract (ADR 053) is separate; a behaviour there may cite a variable id.

## Not decided here

- **`client_encoding`.** The PostgreSQL document sends `UTF8` and refuses another reported value. No task or earlier ADR states it; it is added here because text is decoded as UTF-8. It was confirmed with this ADR's acceptance. The PostgreSQL skeleton sends `UTF8` and does not yet refuse another reported value.
- What the driver does when the application changes a pinned value later, and how `TIMESTAMP` stays safe behind a proxy that reports nothing.
- `PAD_CHAR_TO_FULL_LENGTH`, which pads `CHAR` values and is not visible in a result.
- How session defaults are applied behind a pooler that refuses or drops a startup parameter. P2-T13 measured `search_path`, `TimeZone` and `application_name` and decided it in ADR 064.
- For SQLite: what an opt-in to WAL does on a database that cannot use it (in memory, for one), a read-only handle, and whether a caller may choose other values than those of decision 5.

## Evidence

- `bun test tools/gen-session` checks the four documents and planted faults, each failing by name. This shows the documents are consistent, not that a driver or a pooler behaves as they say.
- The endpoint effects come from `research/fs-06/`, `research/fs-09b/`, `research/fs-19/` and `research/fs-21/`. The SQLite document rests on ADR 046 and `research/fs-08/`. Nothing was re-run.
- The `sessionDefaults` examples were sent once by hand as startup parameters to PostgreSQL 16.16 on a direct connection: `current_setting` returned the sent text for all of them, and `current_schemas` returned the listed names (`$user` as the user name). That script is not committed and CI does not run it.

## Basis

Roadmap row P2-T10; `spec/needs/2026-12-sibling-backlog.md` rows CP-10 and PS-01 to PS-05; ADR 046, 051, 053, 057 and 058; FS-06, FS-08, FS-09b, FS-18, FS-19, FS-21 and FS-22.
