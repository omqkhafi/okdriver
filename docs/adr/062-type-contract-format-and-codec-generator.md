# 062. Type contract format: one type file per engine, and codecs, tests and docs generated from it

## Status
Proposed

## Context
P2-T07 needs one place that says, per engine, what each type is on the wire, what value it becomes and what a parameter may be, so that the first codec code (P7) starts from data and not from habit. ADR 012 wants the core artifacts generated from the spec, ADR 016 leaves the binary list to FS-09 and FS-21, ADR 057 adds the raw-cell mode and the integer and numeric rules (CD-01 to CD-03), and ADR 059 sets the encoder rules.

## Decision
1. **Format.** `spec/type-contract.schema.json`, format `okdriver-types/1`. One file per engine, `spec/<engine>/types/types.json`: the session settings the decoding needs, the raw-cell description, the rules with the studies they rest on, the types, and the shapes. A type has its wire type id, format, output, codec names, sources, decode vectors and encode vectors.
2. **Generator.** `bun run gen:codec` (`tools/gen-codec/`) writes `spec/<engine>/types/generated/`: `codec.ts`, `codec.test.ts` and `README.md`. The files are committed and never edited by hand; a test fails when they differ from the generator's output. The generated module imports nothing: the hand-written helpers in `tools/gen-codec/runtime/` are copied into it. It is specification output, not driver code; where the codec lives in `src/` is decided when an engine is built.
3. **Decoders per shape.** One function per result shape. A row allocates the row and its values; 8-byte reads go through one reused scratch buffer (FS-01c). The function body is plain JavaScript, so the build-time module and the run-time `new Function` form are the same source (FS-09).
4. **PostgreSQL binary list.** Results are binary for `int4`, `int8`, `float8` (FS-09) and for `date`, `timestamp`, `timestamptz`, `interval`, `timetz`, `bytea` (FS-21) [V EV-0040], and for arrays and ranges of them. Everything else is text. FS-21 did not cover arrays and ranges; their vectors are the server's own `array_send` and `range_send` bytes, and `tools/gen-codec/verify-pg.ts` repeats the comparison under different settings. Their parameter encoders write a text literal from the element encoder's text, with every element and bound quoted; a nested array that is not rectangular, or has more than 6 dimensions, is refused.
5. **MySQL and MariaDB.** Binary for the fixed-width integers (`TINYINT` and `INT` included), `FLOAT`, `DOUBLE`, `YEAR`, `DATE`, `DATETIME`, `TIME`, `TIMESTAMP`; text bytes for strings, `DECIMAL`, `BIT`, blobs, `JSON`, `ENUM`, `SET`. A result with `FLOAT` needs the binary protocol even for a one-off statement [V EV-0070]. The session pins `character_set_results=utf8mb4` and `time_zone='+00:00'` [V EV-0071]; holding them is P2-T10. A one-off statement uses the text protocol (FS-09b), so each binary-listed type except `FLOAT` also has a text decoder (`textDecode`, with `textWire` in its vectors), and a shape without a `FLOAT` column has a `text_` decoder. Where the server does not take `typeId` for a parameter with these value bytes, the type states `parameterTypeId`: `MEDIUMINT` as `LONG`, `YEAR` as `SHORT`, `FLOAT` as `DOUBLE`, `BIT` as `BLOB`. This follows the task's rule and not FS-09b's proposal, which kept MySQL `TINYINT`, `INT` and the temporals in text on speed: one list for both engines is chosen over that gain.
6. **SQLite.** The integer rule is ADR 046 decision 4. Carriers that only give numbers (D1, Durable Objects) refuse an integer beyond 2^53-1 both ways (FS-23). A 64-bit integer is bound as a bigint (WR-05).
7. **Value model.** `int8` and `BIGINT` give bigint; number is an opt-in that errors beyond 2^53-1. `numeric` and `DECIMAL` give their exact text; PostgreSQL offers number as an opt-in, which asks for the nearest double. PostgreSQL temporals give the server's ISO text in UTC, `infinity` and BC included; MySQL temporals give the server's text form. An interval is `{ months, days, microseconds }`. No decoder returns a `Date`.
8. **Raw cells.** Each shape also has a raw decoder: `string | Uint8Array | null` per cell, with type id and format once per column, not per cell.
9. **Encoders** (ADR 059). Each validates, checks the room left and only then writes into the caller's buffer at a position, and returns the end. An unsupported value is a typed error. Temporal input must be ISO, and `timestamptz` and `timetz` need an offset.

## Consequences
- Adding a type is data, plus one helper when the wire form is new.
- The value model of item 7 is new here. Changing it before an engine is stable costs a regeneration; after that the contract's versioning rules apply.
- An array with a lower bound other than 1 is an error, because a JavaScript array cannot hold the bound.
- Non-ASCII text, and any text on a runtime without `Buffer`, costs one view per string in the generated helper.
- The embedded SQLite encoder refuses an integer-valued number between 2^53 and 2^63; a caller passes a bigint. The service encoder refuses every integer-valued number beyond 2^53-1, a large `REAL` included (FS-23).
- `tools/gen-codec/verify-mysql.ts` compares the MySQL and MariaDB vectors with a real server: the value is stored in a column of the type, the reference is the server's own `CAST` or `HEX`, and `wire`, `textWire` and the parameter bytes are compared with what the server sends and accepts. It was run on MySQL 8.4.13 and MariaDB 11.4.14. It is not part of CI. A refusal vector of an encoder sends no bytes and is not checked against a server.
- **Not verified:** no service carrier was run for these vectors. PostgreSQL was checked on 16.16 only, so the infinite interval of PostgreSQL 17 rests on a hand-written vector. No other MySQL or MariaDB version was run. No speed or allocation figure was measured.

## Evidence
- The generated tests under `spec/*/types/generated/` and `tools/gen-codec/gen-codec.test.ts`.
- FS-09 (`research/fs-09/`), FS-09b (`research/fs-09b/`), FS-21 (`research/fs-21/`), FS-23 (`research/fs-23/`), FS-08 (`research/fs-08/`), FS-01c (`research/fs-01c/`).

## Basis
The P2-T07 task brief; ADR 012, 015, 016, 017, 046, 057 and 059.
