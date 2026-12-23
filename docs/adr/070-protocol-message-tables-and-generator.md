# 070. Protocol message tables and the reader generator

## Status

Proposed

Written in P2-T03. It builds on ADR 012 (the executable spec generates the core artifacts) and ADR 065. Spec area: `spec/protocol/` (new).

## Context

ADR 012 wants the protocol cores generated from the spec. FS-13 found that a generated core came within noise of a hand-written one from its level 1 output (a `switch`, a reader per message) on the runtimes its instrument could resolve. The cores of P2-T04 and P2-T09 are hand-written.

## Decision

1. **The language is data.** A table is one JSON document per protocol family, in the format of `spec/protocol/message-table.schema.json`: messages with a direction and a tag, and fields with a type, a fixed or referenced length, a repeat count, a condition, the protocol versions and the engines they belong to. It holds no code.
2. **Forks and versions are resolved at generation time.** A generated reader is for one engine, version and direction.
3. **The generator emits parsing, never meaning.** It writes framing, the carry of a split message, the `switch` on the tag and each message's reader. A subclass says what the values mean. Which fields a reader hands over is the generator's input (`tools/gen-protocol/targets.ts`), not part of the spec.
4. **A reader works on `(bytes, start, end)`** of the transport's buffer and hands strings and bytes over as ranges. FS-13's level 1 builds a view per message, which the hand-written core does not, so its dispatch shape is used with the direct integer reads of its level 3.
5. **Specialisations in use:** messages named as frequent are tested first; a reader with no loop is written into its `case`.
6. **The output is deterministic.** It depends on the table text and the target only, and carries the table's SHA-256.
7. **Neither generated reader replaces its hand-written core.** From P2-T03b, allocation per message is the blocking check and wall time is report-only (PS-STD-01). The check is frozen in a rules file before its run and reads: the generated reader's median bytes per message is at most the hand-written core's plus 0.5 B, in every cell. No recorded run passes it for every PostgreSQL cell:
   - `rules-2.json` failed one cell, Node `mixed-16k`, on two states of the hand-written core [V EV-0203].
   - `rules-3.json` was written after those failures and keeps a warm core alive through the windows. It also adds a planted allocation that the check must catch, and does. It failed two other cells [V EV-0204].
   - A diagnostic run afterwards shows these PostgreSQL differences vanish with a window four times as long [V EV-0205]. It explains the results and does not change them.
8. **The MySQL-family generator** frames int24 packets and writes one reader per packet; a packet has no tag, so the subclass picks the reader from the state of the conversation. A field may be marked `optional` (a shorter message ends before it) or conditional on the byte that stands there (`when.next`); a capability the client always names is resolved while generating. The reader is equal to the hand-written core on the streams of EV-0202 [V EV-0202]. It is over the allocation limit in six mixed-stream cells [V EV-0206], and on Bun one of them stays over at four times the window [V EV-0205].
9. **rules-4 (P2-T03c) adopts neither.** It was committed alone before its first run. It measures 400,000 messages after 100,000 of warm-up, alternates the hand-written core with one other side in one process, and allows 1.0 B. A run counts only if hand against hand is within 0.3 B and a planted 2 B per message is seen. Each family was run once:
   - PostgreSQL: **void**. Two Node data cells have an A/A spread of 0.52 and 0.49 B. Their windows sit on levels about 0.5 B apart, and two identical sides can have their medians on different ones. No cell's difference is above 0.000 B; a void run judges nothing [V EV-0222].
   - MySQL family: **valid, fail**. All Bun cells and the Node data cells pass. The four Node mixed cells are over by 4.5 to 8.5 B [V EV-0223].
10. **One cause found and fixed.** The `binary` decoder of the MySQL family used `Uint8Array.from` on a typed array, which walks it as an iterable. That allocates for every binary value, and on Bun the generated side also allocated the iterators, about 4.6 B per message on `mysql-mixed-small`. Both cores now use the copy constructor. The fault was in the meaning copied into both, not in the parser or the generator [V EV-0224].
11. **How the harness gets its bytes on Node under rules-4.** A backing store per carried message reaches V8's external-memory limit inside a segment and starts a collection, which the rule refuses. The allocator of `alloc-4.ts` hands out views of one buffer made once. The bytes asked of it are counted as before. The rule does not say how the allocator gets its bytes, and the run is the first with this one.

## Consequences

- Equality with both hand-written cores is shown on recorded and synthetic streams [V EV-0180] [V EV-0202], and the contract suites pass with the changed decoder [V EV-0226]. A change to either side that alters what the sink is told fails `bun test`.
- The per-query allocation gate passes; it has no MySQL-family cell [V EV-0227].
- With one core in a process the Node mixed cells differ by at most 0.8 B. rules-4 puts both cores into one process and its A/A side only one, so its validity gate does not see what sharing a process does [V EV-0225].
- The semantics of each core exist twice (`tools/gen-protocol/harness`). A change to `src/engines/postgres/core.ts` or `src/engines/mysql-family/core.ts` has to be made there too, or the equality test fails.
- The generator refuses what it cannot read (a conditional repeat, a condition it cannot resolve, a byte order that does not go with the framing) instead of guessing.
- The same bytes come out of Bun and Node [V EV-0181].
- Wall time, report-only: the PostgreSQL reader's median ratio is 1.01 to 1.08 [V EV-0207]. Node's A/A stays off 1, so small differences there are not resolved.

## Alternatives rejected

- **A table that holds handler code.** The spec would stop being data that a test or another generator can read.
- **A tuple or payload view per message.** It allocates on every message.
- **A third allocation rule after `rules-3.json` failed, inside P2-T03b.** Choosing a longer window after seeing which cells fail is choosing the result. rules-4 was written in P2-T03c and frozen before its run.
- **Judging the void PostgreSQL run, running it again, or a rules-5 after these results.** Each would choose the result after seeing it.
- **Adopting the MySQL-family reader on its Bun cells.** Since P2-T03c each family is decided by itself, and a family has to pass in both runtimes.

## Not done

- **Adoption.** rules-4 could not judge PostgreSQL and failed the MySQL family. Another rule needs a review before its run. Two things this one showed: its A/A gate of 0.3 B is narrower than the levels about 0.5 B apart that Node's data windows sit on, and putting two cores into one process is not what a program does.
- **The cause of the Node mixed excess** of the MySQL family is not found [V EV-0225].
- **The session state inside an OK packet** is not in the MySQL table: its presence depends on a status bit, which `when` cannot say. The subclass reads it from the bytes of `info`.
- **Encoders.** The client messages are read back by generated readers and compared; nothing generates the writing side.
- **workerd**, which FS-13 measured, was not run.

## Evidence

- EV-0180 to EV-0184 (P2-T03), EV-0202 to EV-0207 (P2-T03b), EV-0222 to EV-0227 (P2-T03c).
- `tools/gen-protocol/bench/`: `rules.json` with `results-run1.json`, `results-run2.json`, `results.json` (P2-T03); `rules-2.json` with `results-2-postgres-before-78.json` and `results-2-postgres.json`; `rules-3.json` with `results-3-postgres-alloc.json`, `results-3-mysql.json` and `results-3-mariadb.json`; `diagnostics.json`; `rules-4.json` with `results-4-postgres.json`, `results-4-mysql-family.json`, `diagnostics-4.txt` and `gate-p2-t03c.json`.
- The extra bytes P2-T03 reported for Node's mixed stream came from its instrument: it added the `arrayBuffers` delta, which moves with the time old buffers are swept. `rules-2.json` counts the V8 heap without code spaces and the bytes asked of the allocator.

## Basis

ADR 012, 044, 047, 051, 065; FS-13; PS-STD-01; constitution principles 1, 8, 10 and 13.
