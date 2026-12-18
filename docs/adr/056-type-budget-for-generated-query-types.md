# 056. Type budget for the generated query types: a steady-state gate and a first-use gate, formulation B, TypeScript 7 as the measured and supported line

## Status

Accepted

Written after FS-16 and FS-16b. It settles the budget that the generated types of the query surface are held to, the formulation the generated variant uses, and the TypeScript versions the repository builds on and supports. It changes no code and no study: the evidence is in `research/fs-16/` and `research/fs-16b/`, which this ADR reads and does not touch. It changes the reading of the per-expression gate that FS-16 froze, and says so.

## Context

FS-16 asked whether the public API types scale to a generated schema of 500 tables. The planner froze a budget in `research/fs-16/rules.json`: at 500 tables with 40 call sites, type-check at most 10 s and at most 2,000,000,000 bytes of peak memory; at 1000 tables, at most 3 times the 500-table time; and no single `checkExpression` over 100 ms in the compiler's own trace, read as the median over 3 traced cold-default runs of the largest expression of any file, at both sizes. The inferred variant does not compile at 1000 tables. The generated variant passes time, memory and ratio and reads 374 ms (500 tables) and about 800 ms (1000) for its largest expression [V EV-0008]. The owner decision of 2026-12-02 kept the 100 ms gate and asked whether a different formulation of the shared builders gets under it.

FS-16b tried three formulations over the same generated schema, under a rule frozen before any run. A moves the operator check into generated per-column metadata. B adds to A a generated table of legal ON partners keyed by left column and joined table, so that `join` is a lookup. C is the floor: plain lookups on per-operator registries, overloads, and no type parameter constrained by the scope's column union. All three pass time, memory and ratio in all four configs. All three fail the expression gate under the frozen reading: A reads 257 and 447 ms, B 143 and 344 ms, C 184 and 385 ms, against 332 and 638 ms for the re-measured FS-16 baseline [V EV-0009]. The frozen outcome is "none passes".

What the traces show about B is that the failing expression is not the join chain. The 4-join chain (call site 15) reads 29 ms at 500 tables and 70 ms at 1000. The largest expression is the first `join` of the program (call site 11: 143 and 344 ms), and at 1000 tables call site 17 reads 295 ms. The study's reading is that this is a one-time cost paid by whichever expression first touches a large generated registry, and that a per-expression gate counts it against that call site. A supplementary single-checker traced run reads B's largest expression at 38 ms (500) and 79 ms (1000), and 1 and 4 ms when the same 40 call sites are checked a second time [V EV-0011]. FS-16b states that the frozen gate counts a one-time cost and that moving it to another call site changes who pays, not the cost.

ADR 042 builds with `tsc -b` on TypeScript 7.0.2, the native compiler. `package.json` pins `^7.0.2`. `src/` has no published types yet.

## Decision

1. **The 100 ms gate is split in two.** The time, memory and ratio gates of FS-16 stay exactly as frozen: at 500 tables, in each of the four configs (cold and warm, default and `--singleThreaded`), median wall time at most 10 s and highest peak memory at most 2,000,000,000 bytes; at 1000 tables, median wall time at most 3 times the 500-table time, per config. The per-expression gate becomes two gates, both read from the same traces and the same four configs, at 500 and at 1000 tables, with the same median of 3 traced cold-default runs:
   - **Steady-state gate.** No single `checkExpression` over 100 ms, counting each call site after the first use of the generated registries it touches. The first-use cost is excluded from this gate and measured by the next one.
   - **First-use gate.** The one-time cost that the first expression pays when it touches a large generated registry has its own named budget: no single first-use `checkExpression` over **500 ms**, at 500 and at 1000 tables, read the way the frozen trace was read (median over 3 traced cold-default runs of the largest such expression).

   The number is proposed from FS-16b's measurements of B: 143 ms (500 tables; runs 143, 119 and 167) and 344 ms (1000; runs 331, 348 and 344), with 295 ms for call site 17 at 1000 [V EV-0009]. 500 ms is 1.45 times the largest B median at 1000 tables and above every traced run of B, which leaves room for the run-to-run spread seen there (143 against 119 to 167 ms at 500 tables) and for a different machine. It still catches a regression: an expression at the level A reaches at 1000 tables (447 ms median, 555 ms largest) is only just over it, and one at the level of the old inferred variant (seconds) is far over it. The number applies to both sizes. At 500 tables it leaves more than three times the measured B median, and a first-use regression there that stays under 500 ms is not caught; the 1000-table reading is the binding one. The budget changes only by a new ADR.

2. **This changes the frozen FS-16 and FS-16b reading, and the old reading is no longer the gate.** Before: one gate, any expression of any file at most 100 ms, the first-use cost counted against whichever call site comes first. B fails it at 143 ms (500 tables) and 344 ms (1000). After: two gates, B's steady-state expressions at most 100 ms and its first-use expressions at most 500 ms. Under the new reading B passes both: its call site 15 reads 29 and 70 ms, the largest expression outside the first uses, in the first traced run, is 68 ms at 500 tables (call site 19) and 70 ms at 1000 (call site 15), and the first uses read 143 ms (500) and 344 ms (1000) [V EV-0009] [V EV-0010]. The FS-16b verdict file keeps its recorded outcome ("none passes"); it was computed under the old reading and is not edited. This ADR is the only place that says the reading changed.

3. **Adopt formulation B for the generated variant.** Operators are generated per-column metadata (A): one entry per qualified column giving the value each operator takes, `never` where the column does not allow it, `null` for `is` when the column can be null, and `where` takes a lookup of that entry. Joins are looked up from a generated table keyed by left column and joined table (B): `join` takes the left column, the joined table and the ON partner as lookups, with the scope enforced on the argument and not on a constrained type parameter. The generated variant of the public types is written this way. The evidence for adopting it:
   - Call site 15, the 4-join chain, reads 29 ms at 500 tables and 70 ms at 1000, against 314 and 555 ms on A [V EV-0010].
   - All 40 assertions and 25 negatives pass at 500 and 1000 tables, and all 11 planted faults are caught by name [V EV-0010].
   - A differential check of 40,069 probe statements (25,704 `where`, 7,992 `update().where`, 6,373 `join`, over 62 sampled tables) finds zero lines that differ from the baseline, none accepted that the baseline rejects and none rejected that it accepts [V EV-0010].
   - Mutation demonstrations show that the differential check fires: B with the ON column of `join` typed `string` differs from the baseline on 2177 lines, and A with `like` allowed on ordered columns on 258 [V EV-0010].
   - Time and memory: B reads 0.76 s and 309 MB at 500 tables (cold-default), ratios 1.98x to 2.19x [V EV-0009].

   C is recorded as the floor, not adopted. It removes relation work altogether (7 to 12 `structuredTypeRelatedTo` events in a trace against 280 for the baseline) and still reads 184 and 385 ms at the first `where`, and it passes the same collapse check and differential check [V EV-0012]. So the old single gate cannot be reached for this surface by writing the existing public surface more cheaply. The gate split in rule 1 is what B passes, not a relaxation that a cheaper writing would have made unnecessary.

4. **TypeScript versions.**
   - The repository builds, measures and gates on TypeScript 7 only: the native compiler of ADR 042 (`tsc -b`). Every number in this ADR is from TypeScript 7.0.2.
   - The official consumer minimum is **TypeScript 7.0**.
   - The first task that publishes public types adds a CI job that compiles the published `.d.ts` on TypeScript 6.0, with no performance gate. If it passes, the documentation may say that 6.x compiles, without a speed guarantee. If it fails, 7.0 stays the only supported line and the reason is written down where the support is stated. Nothing is added now: `src/` has no published types yet, and this ADR changes no workflow.

## Open questions

These stay unsettled although the decision is. None of them was measured or profiled in FS-16 or FS-16b.

1. **Why one traced single-checker run gives B 38 ms (500 tables) and 79 ms (1000) while the four-checker reading gives 143 and 344 ms** [V EV-0011]. FS-16b names CPU contention between four checkers on 4 CPUs as the candidate and does not establish it.
2. **The compiler-internal cause of the first-use cost.** The trace shows it as self time of the first expression and not as relation events. The compiler was not profiled.
3. **Whether users see the first-use cost or the steady state.** The language service (editor completion and hover), declaration emit and incremental builds were not measured.
4. **Chain shapes other than the 4-join chain.** Site 15 is the only chain, and which call site pays a first use depends on the order of the call sites in one seeded schema family.

## Consequences

- The type gate has a number for the cost that the study could not pay down: a first use of a large generated registry. A regression in the steady state and a regression in the first use fail different gates and name different causes.
- The split depends on telling a first use from a steady-state expression in a trace, and FS-16b did that by reading call-site order. The task that builds the gate must define the split mechanically (for example a block of priming call sites, one per generated registry, read against the first-use gate, with every later expression read against the steady-state gate), must run it on B, and must report if B does not pass both gates under that definition. This ADR claims that B passes under the reading in rule 2, which rests on FS-16b's call-site readings and the single-checker run, not on a gate that has run.
- The steady-state claim is supported at 1000 tables by the supplementary single-checker row (79 ms for the largest expression, first use included), which is one traced run. Its margin to 100 ms is the thinnest in this ADR.
- The generated schema grows. B's `schema.ts` is 4.59 MB at 500 tables and 9.9 MB at 1000, against 2.53 and 5.4 MB for the baseline [V EV-0013]. What that costs to ship, to open in an editor or to diff was not measured. ADR 042's one package ships generated types per schema as a `.d.ts` or generates them into the user's project; either way this size is a cost that rule 3 accepts.
- The generator that emits B's metadata is more generated text, not different text (ADR 012). It emits text from a model and uses no TypeScript compiler API (ADR 026).
- TypeScript 7.0 as the only measured line means a consumer on 6.x gets no promise until the 6.0 job exists and passes. Native-compiler timings are not claimed for any other compiler.
- Evidence records EV-0008 to EV-0013 are `stated`: a study README states the result and nothing here re-ran it. They name TypeScript as the product, so a new major release of TypeScript is a re-verification trigger. The gate itself, once built, is what verifies.
- `research/` is not changed. The FS-16 and FS-16b READMEs keep their own wording, including their "decides nothing" lines.

## Evidence

- FS-16 (`research/fs-16/README.md`) and FS-16b (`research/fs-16b/README.md`, `research/fs-16b/rules.json`, `research/fs-16b/results/verdict.json`), cited through EV-0008 to EV-0013. Both studies froze their rules before the runs, tried them on a toy through the real verdict function, and recorded each cell.
- The numbers in rules 1 to 3 are the studies' medians of 3 traced runs and 7 untraced repeats on one machine (4 CPUs, 16 GB, Linux 6.18, Bun 1.4.4, TypeScript 7.0.2). Tracing overhead is in every trace number and in no gated time.
- This ADR is documentation. `bun test` checks that every `[V]` here cites an existing record. That is evidence the citations resolve. It is not evidence that the study results are true beyond what the studies show.

## Basis

FS-16 and FS-16b and their owner decisions of 2026-12-02 and 2026-12-18; ADR 012, 026, 042, 053, 054 and 055; constitution principles 1 and 10.
