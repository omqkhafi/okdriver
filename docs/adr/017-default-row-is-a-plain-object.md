# 017. Default row is a plain object

## Status
Accepted

Roadmap status: Changed in round 4

## Decision
Default row is a plain object; class and array modes optional

## Basis
Serialisation and equality expectations

## Note (2026-12-19)
ADR 057 adds a raw-cell row mode beside the plain-object default: each cell is `string | Uint8Array | null` with its type OID and format code, and codecs are opt-in. The decision above is not rewritten.
