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
7. **Neither generated reader replaces its hand-written core.** `src/engines` is unchanged. From P2-T03b, allocation per message is the blocking check and wall time is report-only (PS-STD-01). The check is frozen in a rules file before its run and reads: the generated reader's median bytes per message is at most the hand-written core's plus 0.5 B, in every cell. No recorded run passes it for every PostgreSQL cell:
   - `rules-2.json` failed one cell, Node `mixed-16k`, on two states of the hand-written core [V EV-0203].
   - `rules-3.json` was written after those failures and keeps a warm core alive through the windows. It also adds a planted allocation that the check must catch, and does. It failed two other cells [V EV-0204].
   - A diagnostic run afterwards shows these PostgreSQL differences vanish with a window four times as long [V EV-0205]. It explains the results and does not change them.
8. **The MySQL-family generator** frames int24 packets and writes one reader per packet; a packet has no tag, so the subclass picks the reader from the state of the conversation. A field may be marked `optional` (a shorter message ends before it) or conditional on the byte that stands there (`when.next`); a capability the client always names is resolved while generating. The reader is equal to the hand-written core on the streams of EV-0202 [V EV-0202]. It is over the allocation limit in six mixed-stream cells [V EV-0206], and on Bun one of them stays over at four times the window [V EV-0205].

## Consequences

- Equality with both hand-written cores is shown on recorded and synthetic streams [V EV-0180] [V EV-0202]. A change to either side that alters what the sink is told fails `bun test`.
- The semantics of each core exist twice (`tools/gen-protocol/harness`). A change to `src/engines/postgres/core.ts` or `src/engines/mysql-family/core.ts` has to be made there too, or the equality test fails.
- The generator refuses what it cannot read (a conditional repeat, a condition it cannot resolve, a byte order that does not go with the framing) instead of guessing.
- The same bytes come out of Bun and Node [V EV-0181].
- Wall time, report-only: the PostgreSQL reader's median ratio is 1.01 to 1.08 [V EV-0207]. Node's A/A stays off 1, so small differences there are not resolved.

## Alternatives rejected

- **A table that holds handler code.** The spec would stop being data that a test or another generator can read.
- **A tuple or payload view per message.** It allocates on every message.
- **A third allocation rule after `rules-3.json` failed.** A longer window would very likely pass PostgreSQL, but choosing it after seeing which cells fail is choosing the result.
- **Adopting the MySQL-family reader alone.** Its adoption was conditional on PostgreSQL passing, and it does not pass the check itself.

## Not done

- **Adoption.** It needs an allocation rule whose resolution is finer than its margin. With one-time JIT work inside a window of 100,000 messages the instrument moves by about 1 B per message, twice the 0.5 B margin. A new rules file with a longer window, reviewed before its run, is the next step.
- **The cause of the Bun `mysql-mixed-small` excess** [V EV-0205] is not found.
- **The session state inside an OK packet** is not in the MySQL table: its presence depends on a status bit, which `when` cannot say. The subclass reads it from the bytes of `info`.
- **Encoders.** The client messages are read back by generated readers and compared; nothing generates the writing side.
- **workerd**, which FS-13 measured, was not run.

## Evidence

- EV-0180 to EV-0184 (P2-T03), EV-0202 to EV-0207 (P2-T03b).
- `tools/gen-protocol/bench/`: `rules.json` with `results-run1.json`, `results-run2.json`, `results.json` (P2-T03); `rules-2.json` with `results-2-postgres-before-78.json` and `results-2-postgres.json`; `rules-3.json` with `results-3-postgres-alloc.json`, `results-3-mysql.json` and `results-3-mariadb.json`; `diagnostics.json`.
- The extra bytes P2-T03 reported for Node's mixed stream came from its instrument: it added the `arrayBuffers` delta, which moves with the time old buffers are swept. `rules-2.json` counts the V8 heap without code spaces and the bytes asked of the allocator.

## Basis

ADR 012, 044, 047, 051, 065; FS-13; PS-STD-01; constitution principles 1, 8, 10 and 13.
