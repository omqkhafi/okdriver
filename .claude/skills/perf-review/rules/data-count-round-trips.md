# Round trips are counted exactly

**Category:** Recommended

**Evidence:** ADR 014 sets one round trip as the target; PERF.md flags any increase. A count is exact and needs no repeat.

## Bad

"This should be one round trip."

## Good

"3 messages out in 1 write, 1 read for the reply: 1 round trip (trace attached)."

## How to measure

Count client writes that wait for a server reply, from a protocol trace of the operation. Report it per operation.

## Source

<https://www.postgresql.org/docs/current/protocol-flow.html>
