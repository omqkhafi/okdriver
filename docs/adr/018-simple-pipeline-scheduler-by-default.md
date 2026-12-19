# 018. Simple pipeline scheduler by default

## Status
Accepted

Roadmap status: Settled; Open (FS-05)

## Open question
Not fully settled; FS-05 decides the remaining question.

## Decision
Simple pipeline scheduler by default; smarter policies optional

## Basis
[V EV-0003] Field report of a regression in a latency-aware scheduler

## Note (2026-12-19)
Superseded in part by ADR 058, which decides the remaining question: sharing on by default, `rtt-aware` with DMAX 256 and floor 16 on direct connections, and depth 16 behind a pooler. The decision text above is not rewritten.
