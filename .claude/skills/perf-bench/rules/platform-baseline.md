# Then a platform baseline

**Category:** Recommended

**Evidence:** Owner brief.

## Bad

Comparing a driver only with an older version of itself.

## Good

Drivers: raw `Bun.SQL` or a raw socket call on the same server. Codecs: `TextDecoder` on the same bytes.

## How to measure

Report ours, the baseline and the ratio, from the same paired rounds.

## Source

<https://bun.sh/docs/api/sql>
