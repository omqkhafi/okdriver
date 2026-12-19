# 016. Binary results only for a fixed OID list

## Status
Accepted

Roadmap status: Settled; list Open (FS-09)

## Open question
The OID list is not settled; FS-09 decides it.

## Decision
Binary results only for a fixed built-in OID list

## Basis
Extension OIDs are unstable across databases

## Note (2026-12-19)
ADR 057 adds `timestamp`, `timestamptz`, `interval`, `timetz` and `bytea` as candidates for the binary list, so that decoding does not depend on session settings (FS-21). The decision above is not rewritten, and FS-09 and FS-21 decide the list.
