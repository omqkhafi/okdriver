# FS-05b: pipeline scheduler, second run with an amended rule

Status: in progress. This first version is written before the measured runs; the final README replaces it in the last commit.

Research only. This folder changes no OKDriver source, test, doc, ADR, `AGENTS.md` or root file. Spec area: none yet. Feature record: none (research).
No ADR number is reserved. ADR 018, 019, 024 and 034 are not touched.

Base: `origin/main` at `9e721a6ffc00b81349301eee7d72ec97d33f30db`.

## Why

FS-05 found no default policy under its frozen rule. Two defects were the brief's, not the policy's: client CPU per statement gated "within noise" with no
tolerance floor (10 of rtt-aware's 11 failing units fail only on that, by +3% to +15%), and "wins somewhere" compared a policy's worst run to the best run of a
policy within noise, which cannot be won. The old data cannot be re-judged; new runs can.

## Order

1. Null comparison on the real harness, floors, `rules.json` frozen, toy test. 2. Real direct cells on PostgreSQL 19.0. 3. PgBouncer 1.26.1 reduced cells. 4. Delayed sharing-off cells.
