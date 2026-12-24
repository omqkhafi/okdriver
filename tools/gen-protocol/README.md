# gen-protocol

Reads the message tables of `spec/protocol/` and writes a TypeScript reader (ADR 070). The generator is not published. Its readers of what a server sends are the parsers of `src/engines/postgres` and `src/engines/mysql-family`. Those bound each message and grow the buffer of a split one (ADR 068 decision 10).

| Path | What it is |
| --- | --- |
| `model.ts`, `check.ts` | The table types, the selection of an engine and a version, and the checks a schema cannot express. |
| `generate.ts`, `targets.ts` | The emitter, and what it is asked to emit. |
| `generated/` | The readers of what a client sends, used by the tests. Do not edit them or `src/engines/*/reader.ts`: run `bun run gen:protocol`. |
| `harness/` | Writes down what a core tells its sink, and the recorded hashes of what the hand-written cores told it. |
| `fixtures/` | Bytes recorded from PostgreSQL 16.16 (`record.ts`, the cancel key overwritten) and from MySQL 8.4.13 and MariaDB 11.4.14 (`record-mysql.ts`), and `golden.json`. |
| `bench/` | The rules files, each frozen before its runs (`rules-5.json` decided adoption), their results and diagnostics. The scripts were removed with the hand-written parsers. |

`bun test tools/gen-protocol` needs no database. Per-query allocation is gated by `research/p2-t04`.
