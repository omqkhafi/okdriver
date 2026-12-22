# 060. The platform is open to more engines

## Status
Accepted

## Context
ADR 001 puts four engines in scope before 1.0 and ADR 003 designs the shared platform for those four. Neither says what a fifth engine would cost. P2-T04 writes the final contracts, so the question is asked before they freeze.

## Decision
1. **Scope.** The scope before 1.0 stays PostgreSQL, MySQL, MariaDB and SQLite. ADR 001 is unchanged.
2. **Platform.** The shared platform of ADR 003 must take a new engine with zero platform changes. A new engine enters only through the admission rules of ADR 039, in its class: network (the wire class of ADR 005), embedded or service.
3. **P2-T04 exit gate.** It adds a fifth-engine skeleton for DuckDB (columnar results, and a native library instead of a protocol) that passes the same contracts with zero platform changes. If the skeleton needs a platform change, the contract is fixed before it freezes. The skeleton is a contract test, not support.
4. **OKLite.** A future embedded engine of our own (working name OKLite) would enter as an embedded engine. It is a separate project.
5. **Driver and OKModel.** OKDriver owns, per engine, the placeholders and the tagged template, the codecs, identifier quoting and capabilities. Translating SQL text between dialects (`ON CONFLICT` against `ON DUPLICATE KEY`) belongs to OKModel. The driver exposes capabilities so that OKModel can decide.

## Consequences
- The P2-T04 gate is wider: a contract that fits the four engines and not the skeleton does not freeze.
- DuckDB gains no feature record, no inventory cell, no support claim and no place in the published package from this ADR.
- The contracts that ADR 044 leaves owned by their class stay under its decision 4 until a study says otherwise.

## Evidence
No correctness or performance claim is made. Nothing has been built or measured: whether the contracts can take the skeleton with zero platform changes is what the P2-T04 gate tests.

## Basis
Owner decision, in the task brief for this ADR; ADR 001, 003, 005, 039, 044.
