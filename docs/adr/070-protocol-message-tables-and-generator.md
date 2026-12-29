# 070. Protocol message tables and the reader generator

## Status

Accepted

Accepted at the stage 3 exit gate: both generated readers are in `src/`, and the contract suites on them pass in CI on real servers [V EV-0238, EV-0239].

Written in P2-T03. It builds on ADR 012 (the executable spec generates the core artifacts) and ADR 065. Spec area: `spec/protocol/`.

## Context

ADR 012 wants the protocol cores generated from the spec. Until P2-T03d the cores were hand-written. FS-13 found that a generated core came within noise of a hand-written one from its level 1 output (a `switch`, a reader per message) on the runtimes its instrument could resolve.

## Decision

1. **The language is data.** A table is one JSON document per protocol family, in the format of `spec/protocol/message-table.schema.json`: messages with a direction and a tag, and fields with a type, a fixed or referenced length, a repeat count, a condition, the protocol versions and the engines they belong to. It holds no code.
2. **Forks and versions are resolved at generation time.** A generated reader is for one engine, version and direction.
3. **The generator emits parsing, never meaning.** It writes framing, the carry of a split message, the `switch` on the tag and each message's reader. A subclass says what the values mean. Which fields a reader hands over is the generator's input (`tools/gen-protocol/targets.ts`), not part of the spec.
4. **A reader works on `(bytes, start, end)`** of the transport's buffer and hands strings and bytes over as ranges. FS-13's level 1 builds a view per message, which the hand-written core does not, so its dispatch shape is used with the direct integer reads of its level 3.
5. **Specialisations in use:** messages named as frequent are tested first; a reader with no loop is written into its `case`.
6. **The output is deterministic.** It depends on the table text and the target only, and carries the table's SHA-256.
7. **Both generated readers replace the hand-written parsers** (P2-T03d, points 11 to 13). Points 7 to 10 are the runs before it, which did not adopt. From P2-T03b, allocation per message is the blocking check and wall time is report-only (PS-STD-01). The check is frozen in a rules file before its run and reads: the generated reader's median bytes per message is at most the hand-written core's plus 0.5 B, in every cell. No recorded run passes it for every PostgreSQL cell:
   - `rules-2.json` failed one cell, Node `mixed-16k`, on two states of the hand-written core [V EV-0203].
   - `rules-3.json` was written after those failures and keeps a warm core alive through the windows. It also adds a planted allocation that the check must catch, and does. It failed two other cells [V EV-0204].
   - A diagnostic run afterwards shows these PostgreSQL differences vanish with a window four times as long [V EV-0205]. It explains the results and does not change them.
8. **The MySQL-family generator** frames int24 packets and writes one reader per packet; a packet has no tag, so the subclass picks the reader from the state of the conversation. A field may be marked `optional` (a shorter message ends before it) or conditional on the byte that stands there (`when.next`); a capability the client always names is resolved while generating. The reader is equal to the hand-written core on the streams of EV-0202 [V EV-0202]. It is over the allocation limit in six mixed-stream cells [V EV-0206], and on Bun one of them stays over at four times the window [V EV-0205].
9. **rules-4 (P2-T03c) adopted neither.** It was committed alone before its first run. It measures 400,000 messages after 100,000 of warm-up, alternates the hand-written core with one other side in one process, and allows 1.0 B. A run counts only if hand against hand is within 0.3 B and a planted 2 B per message is seen. Each family was run once:
   - PostgreSQL: **void**. Two Node data cells have an A/A spread of 0.52 and 0.49 B. Their windows sit on levels about 0.5 B apart, and two identical sides can have their medians on different ones. No cell's difference is above 0.000 B; a void run judges nothing [V EV-0222].
   - MySQL family: **valid, fail**. All Bun cells and the Node data cells pass. The four Node mixed cells are over by 4.5 to 8.5 B [V EV-0223].
10. **One cause found and fixed.** The `binary` decoder of the MySQL family used `Uint8Array.from` on a typed array, which walks it as an iterable. That allocates for every binary value, and on Bun the generated side also allocated the iterators, about 4.6 B per message on `mysql-mixed-small`. Both cores now use the copy constructor. The fault was in the meaning copied into both, not in the parser or the generator [V EV-0224].
11. **How the harness gets its bytes on Node.** Under rules-4 and rules-5 a backing store per carried message reaches V8's external-memory limit inside a segment and starts a collection, which the rules refuse. The harness hands out views of one buffer made once. The bytes asked of it are counted as before.
12. **rules-5 (P2-T03d): one reader per process, and it passes.** A process loads the hand-written core or the generated one, never both; fresh processes alternate, and A/A is two sides of hand-written processes. It was committed alone before its first run. Each family was run once:
    - PostgreSQL: **valid, pass**. A/A at most 0.041 B, the planted allocation seen in all 8 cells, generated minus hand-written -0.041 to +0.177 B per message [V EV-0232].
    - MySQL family: **valid, pass**. A/A at most 0.123 B, the planted allocation seen in all 16 cells, -0.011 to +0.123 B per message [V EV-0233].
13. **The final word is the per-query allocation gate**, the whole path against a direct client at 256 B (ADR 058, 065), which is what a user pays. It gained MySQL 8.4 and MariaDB 11.4 cells first, which the hand-written cores pass [V EV-0234]. With the generated readers in `src/` it passes in every cell on Bun and Node [V EV-0235]. So both are adopted: the generator writes `src/engines/postgres/reader.ts` and `src/engines/mysql-family/reader.ts`, each core extends its reader and says what the messages mean, and the hand-written parsers are deleted. There is no parallel path. The `alloc-gate` CI job runs the gate.

## Consequences

- ADR 081 extends this: a generated reader of a server's messages hands on no field that crosses the end of its message, and a table can bound an integer.
- A change to a server message of these two families is made in the table and `tools/gen-protocol/targets.ts`, then `bun run gen:protocol`. The meaning is written once, in the core.
- The equality with the deleted cores is kept as recorded hashes of what they told their sink [V EV-0236]. A change to what a core tells its sink changes a hash, which is recorded again in that change, with its reason.
- The contract suites pass on real servers [V EV-0237].
- The Node cell with one caller has 3 B of room on the MySQL family and 7 B on PostgreSQL [V EV-0235]. A change on the query path that allocates fails CI.
- The benchmarks that compared the two readers, and the scripts of rules-1 to rules-5, were removed with the hand-written parsers. Their rules and results stay; the scripts are in the history, rules-5's in commit 33a3019.
- The generator refuses what it cannot read (a conditional repeat, a condition it cannot resolve, a byte order that does not go with the framing) instead of guessing.
- The same bytes come out of Bun and Node [V EV-0181].
- Wall time, report-only, from P2-T03b: the PostgreSQL reader's median ratio was 1.01 to 1.08 [V EV-0207]. rules-5 and the gate do not measure it.

## Alternatives rejected

- **A table that holds handler code.** The spec would stop being data that a test or another generator can read.
- **A tuple or payload view per message.** It allocates on every message.
- **A third allocation rule after `rules-3.json` failed, inside P2-T03b.** Choosing a longer window after seeing which cells fail is choosing the result. rules-4 was written in P2-T03c and frozen before its run.
- **Tuning the in-process limits after rules-4.** rules-5 changes what is measured, one reader per process as a program has it, and leaves the 1.0 B limit and the 0.3 B A/A gate as they were.
- **Judging the void PostgreSQL run of rules-4, or running it again.** Either would choose the result after seeing it.
- **Adopting the MySQL-family reader on its Bun cells after rules-4.** A family has to pass in both runtimes.
- **Keeping the hand-written parsers beside the generated ones.** Two parsers for one protocol drift apart.

## Not done

- **The cause of the Node mixed excess** that rules-4 saw on the MySQL family is not found [V EV-0225]. With one reader per process it is not there [V EV-0233].
- **The session state inside an OK packet** is not in the MySQL table: its presence depends on a status bit, which `when` cannot say. The core reads it from the bytes of `info`.
- **Encoders.** The client messages are read back by generated readers and compared; nothing generates the writing side.
- **workerd**, which FS-13 measured, was not run.

## Evidence

- EV-0180 to EV-0184 (P2-T03), EV-0202 to EV-0207 (P2-T03b), EV-0222 to EV-0227 (P2-T03c), EV-0232 to EV-0237 (P2-T03d).
- `tools/gen-protocol/bench/`: `rules.json` with `results-run1.json`, `results-run2.json`, `results.json` (P2-T03); `rules-2.json` with `results-2-postgres-before-78.json` and `results-2-postgres.json`; `rules-3.json` with `results-3-postgres-alloc.json`, `results-3-mysql.json` and `results-3-mariadb.json`; `diagnostics.json`; `rules-4.json` with `results-4-postgres.json`, `results-4-mysql-family.json`, `diagnostics-4.txt` and `gate-p2-t03c.json`; `rules-5.json` with `results-5-postgres.json`, `results-5-mysql-family.json`, `gate-p2-t03d-before.json` and `gate-p2-t03d-after.json`.
- The extra bytes P2-T03 reported for Node's mixed stream came from its instrument: it added the `arrayBuffers` delta, which moves with the time old buffers are swept. `rules-2.json` counts the V8 heap without code spaces and the bytes asked of the allocator.

## Basis

ADR 012, 044, 047, 051, 065; FS-13; PS-STD-01; constitution principles 1, 8, 10 and 13.
