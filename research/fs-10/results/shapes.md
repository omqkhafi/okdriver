# Where the corpus shapes come from

Read on 2026-12-23 from `omqkhafi/okmodel` at `2c79c851198545fb75c337c3c64e089292cf034a` and `omqkhafi/okengine` at
`c7e25726bb0c72d5a6f47387ee57f43207c67f34`. Shapes were copied, not code. The list is a reading of the main paths by a
search agent, not an exhaustive one. Line numbers were not re-checked one by one. Paths are under each repository's `src/`.

| corpus queries | upstream shape | upstream composition | cite |
| --- | --- | --- | --- |
| pointSelect, updateReturningFence, claimSkipLocked, fencedInsertSelect | idempotency and journal statements | constant string | okengine kernel/idempotency-store.ts, drivers/journal-postgres.ts |
| longUpsert, claimSubquery, orderedQueueClaim, insertAndNotify, jsonExclusion | journal, clock, signals | OKModel `fragment` tag | okengine engine-state/journal.ts, clock.ts, signals.ts |
| setConfigStamp, advisoryLock, notify | RLS stamp, locks, notify | constant or joined array | okengine drivers/pg-rls.ts; okmodel runtime/transaction.ts, watch.ts |
| optionalFilter, optionalAndList, orderDirection, orderLookup, lockSuffix | vault list, find options | string pieces joined at run time | okengine elements/vault/storage.ts, builtin-adapter.ts; okmodel runtime/plan.ts, lock.ts |
| inList, equalsAny, emptyOrList | `IN` as one array or many parameters | imperative sink | okmodel runtime/plan.ts |
| multiRowInsert, valuesGuard, batchUpdate | multi-row writes | loop numbering `$n` | okmodel runtime/write.ts |
| recursiveGuard, windowRank, aggregate, lateralInclude, keysetPage, limitedDelete | include, page, aggregate, claim | imperative sink | okmodel runtime/include.ts, page.ts, aggregate.ts, write.ts |
| whereTree, dynamicInsert, dynamicUpdate, tableFromInput, userSql, inlinedLimit | where-tree compiler, builder, console | built from run-time objects | okengine elements/store/sql-condition.ts, sql-session.ts, console/server/store.ts |

How each project composes SQL:

- OKModel: its main query path is an imperative sink over run-time option objects. Its own `fragment` tag nests a fragment
  in a slot with no marker, and refuses raw text interpolation. About 90% or more of application query paths go through the
  sink or a builder (the agent's estimate, not a count).
- OKEngine: about 55% fully static text, about 25% templates that interpolate table-name constants, about 20% composed at
  run time (the agent's estimate, not a count).

A tag extractor sees none of what an imperative sink builds. The corpus rewrites those shapes with the toy tag to ask
whether a tag could express them, not whether today's code can be extracted.
