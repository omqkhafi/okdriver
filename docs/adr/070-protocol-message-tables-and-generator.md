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
7. **The generated PostgreSQL reader does not replace the hand-written core yet.** The rule was frozen before the first run (`tools/gen-protocol/bench/rules.json`): adopt if every cell is within noise, and no cell allocates more per message. The third run passes every Bun cell and both Node data cells, and fails both Node cells of the mixed stream [V EV-0182] [V EV-0183]. `src/engines` is unchanged. The generator has to specialise further, and the run is repeated under the same rule.

## Consequences

- Equality with the hand-written core is shown on recorded and synthetic streams [V EV-0180]. A change to either side that alters what the sink is told fails `bun test`.
- The semantics of the core exist twice until adoption (`tools/gen-protocol/harness`). A change to `src/engines/postgres/core.ts` has to be made there too, or the equality test fails.
- The generator refuses what it cannot read (a conditional field before a consumed one, `lenenc`, little-endian framing) instead of guessing.
- The same bytes come out of Bun and Node [V EV-0181].

## Alternatives rejected

- **A table that holds handler code.** The spec would stop being data that a test or another generator can read.
- **A tuple or payload view per message.** It allocates on every message.
- **Relaxing the rule for Node's mixed stream.** The control of one failing cell is itself off by 9%, but the rule was frozen, and a separate-process check also showed a gap there before the last specialisation.

## Not done

- **MySQL and MariaDB:** `spec/protocol/mysql-family.json` is written and checked against the schema. There is no emitter for its framing, and nothing shows that the table matches the hand-written core.
- **Encoders.** The client messages are read back by a generated reader and compared; nothing generates the writing side.
- **A further specialisation for the mixed stream**, and finding where its extra bytes per message on Node come from.
- **workerd**, which FS-13 measured, was not run.
- **`COPY ... FROM STDIN` hangs the hand-written core** [V EV-0184]: `Sync` is already sent, the server ignores it during the copy, and after `CopyFail` it waits for another. Not fixed here; the generated harness copies the behaviour.

## Evidence

- EV-0180 to EV-0184.
- `tools/gen-protocol/bench/results-run1.json`, `results-run2.json`, `results.json` (the third run). Between runs the generator gained the two specialisations of decision 5; the benchmark's warm-up grew after run 1 and its allocation window grew tenfold after run 2. `rules.json` did not change.

## Basis

ADR 012, 044, 047, 051, 065; FS-13; PS-STD-01; constitution principles 1, 8, 10 and 13.
