# FS-09b: MySQL and MariaDB, text against binary results

Research only. A runner, decoders, a benchmark harness and result files. It changes no OKDriver source, spec text, ADR or
`AGENTS.md`; the only files outside this folder are the evidence records EV-0070 to EV-0074. Spec area: none yet. Feature record:
none (research). It feeds the P2-T07 type contract and P13 (prepare policy) and decides neither. It is the MySQL part that
`research/fs-09` lists as not done.

Base: `origin/main` at `5f6b039afc2a96fe39d3a08b2ba40f70d9a6b8f2`. Run date 2026-12-23. One 4-core x64 VM (Linux 6.18). Servers
pinned by digest (`scripts/servers.json`): MySQL 8.4.13 and 9.7.4, MariaDB 11.4.14 and 13.1.2 ("current" is the `latest` tag),
each direct and through ProxySQL 3.0.12 with one backend connection per server.

## Findings

**The frozen rule lands on outcome (b) with (c) cases.** The per-type lists differ between the engines, and some types are not
read safely by either format.

1. **Text `FLOAT` is wrong on every server, under every setting.** The server prints 6 significant digits: `16777216` arrives as
   `16777200`. Binary sends the four bytes. `DOUBLE` text was exact.
2. **`TIMESTAMP` is converted to the session `time_zone` in both formats.** A decoder that reads UTC is wrong under `+03:00` and
   `America/New_York`. Under `America/New_York` the instants `2024-11-03 05:30Z` and `06:30Z` arrive as **identical bytes in text
   and in binary** on all four servers (`results/dst.json`), so no decoder can return both, even one that knows the zone.
3. **MariaDB converts stored numbers, dates and times to `character_set_results` in the text protocol; MySQL does not.** Under `utf16`,
   MariaDB's text integers, floats, years, dates and times arrive as UTF-16 and the strict decoder refuses them; binary is
   unaffected. MariaDB converts `DECIMAL` in both formats. MySQL leaves stored numbers alone but converts a **computed**
   `DECIMAL` (`CAST(.. AS DECIMAL)`, a division) in both formats, as MariaDB does (`results/expr.json`). **This setting is the
   whole difference between the two lists.**
4. **MySQL `JSON` follows `character_set_results` while its column reports the binary collation (63).** Under `latin1`, characters
   outside latin1 become `?` and decode "successfully" in both formats; under `utf16` an ASCII document comes back with NUL bytes.
   A decoder cannot gate on the column definition here.
5. **Other state that changes a value in both formats:** `PAD_CHAR_TO_FULL_LENGTH` pads `CHAR` (wrong); a non-utf8
   `character_set_results` makes character, `ENUM`, `SET`, `UUID` and `INET6` columns report another collation (the strict decoder
   refuses); `character_set_results = binary` makes them report collation 63, so a latin1 column returns latin1 bytes.
6. **`sql_mode` (other than pad), `collation_connection` and `div_precision_increment` changed no stored value.** Zero and partial
   zero dates read the same under `NO_ZERO_DATE`. `div_precision_increment` changes a computed value in the server (`1/7` came back
   as `0.14`, `0.142857` or 30 digits), the same in both formats.
7. **ProxySQL 3.0.12:** another client's `SET` never reached the first client (every profile that ran gave the default's counts
   after a handover). It forwarded **no session-state tracking**, so a client behind it is not told of its own `time_zone` or
   `character_set_results` change. With `div_precision_increment` set (profiles `div0`, `div30`, `mix1`), the second client kept
   the only backend and the first got no answer within 8 s, on all four servers.
8. **Changing a setting after `PREPARE` behaved as changing it before** (`set-cached` equals `set`): column definitions come with
   every execute as negotiated here.
9. **Speed depends on the value model for temporal types.** To an object of integers, binary stands for `DATE`, `DATETIME(0)` and
   `TIME(6)`; to the MySQL text form (a string), text is as fast or much faster (`DATETIME(6)` on Bun: 293 against 842 ns per row).

A lax text parser (reported only) returned 12,084 wrong values: `BIGINT` and `DECIMAL` through `Number`, dates through
`new Date`, `BIT` as a boolean, no collation check.

## Correctness

Strict decoders, all servers, both paths, 18 setting profiles, set before or after `PREPARE`, and across a ProxySQL handover.
Values per decoder: text 48,714 ok, 3,042 wrong, 1,512 refused, 690 parse failures; binary 51,780 ok, 612 wrong, 1,512 refused,
54 parse failures. Counts per type, format and profile are in `results/tables.md`.

| types | text fails under | binary fails under | engines |
| --- | --- | --- | --- |
| `FLOAT` | every setting (wrong); also `utf16` on MariaDB | nothing | both |
| `TIMESTAMP(0)`, `(6)` | `time_zone` not UTC (wrong); also `utf16` on MariaDB (refused) | `time_zone` not UTC (wrong) | both |
| integers, `DOUBLE`, `YEAR`, `DATE`, `DATETIME`, `TIME` | `utf16` (parse failure) on MariaDB only | nothing | MariaDB |
| `DECIMAL` | `utf16` on MariaDB | `utf16` on MariaDB | MariaDB |
| `CHAR` | pad mode (wrong); `latin1`, `utf16` (refused) | the same | both |
| `VARCHAR`, `TEXT`, `ENUM`, `SET`, MariaDB `JSON` | `latin1`, `utf16` (refused) | the same | both |
| latin1 `VARCHAR`, MariaDB `UUID`, `INET6` | also `NULL` (refused); latin1 column under `binary` (wrong) | the same | both |
| MySQL `JSON` | `latin1`, `utf16` (**silent wrong** or parse failure) | the same | MySQL |
| `BIT`, `BINARY`, `VARBINARY`, `BLOB` | nothing | nothing | both |
| MySQL integers, `DOUBLE`, `DECIMAL`, `YEAR`, `DATE`, `DATETIME`, `TIME` | nothing | nothing | MySQL |

`BIGINT UNSIGNED` above 2^63 and `DECIMAL(65,30)` are exact in both formats with `BigInt` and strings. Fractional seconds
matched at precisions 0, 3 and 6, including negative `TIME` and hours to 838.

## Speed

FS-09's shape: 128 rows of four columns, interpreter and generated code, series A against the reversed series B, two passes on
Node 24.24.0, Bun 1.5.0 and workerd 1.20261118.1. Binary **stands** only if it is at least 10 percent faster and above the noise
floor on both back ends, on all three runtimes, in both passes. The input is MySQL 8.4's bytes; MariaDB 11.4 sent identical value
bytes for every cell, so it is timed once. `varchar` (same function for both formats) is the control and showed nothing.

ns per row (4 values), text / binary, main pass, interpreter · generated code:

| cell | node24 | bun | workerd | binary stands |
| --- | --- | --- | --- | --- |
| tinyint | 92/81 · 39/23 | 58/48 · 40/22 | 72/63 · 33/17 | no |
| smallint | 106/94 · 56/24 | 69/47 · 53/22 | 88/78 · 48/19 | yes |
| mediumint | 140/105 · 80/36 | 80/49 · 66/23 | 95/77 · 56/20 | yes |
| int | 147/103 · 95/36 | 94/50 · 80/23 | 116/105 · 74/31 | no |
| int_u | 175/140 · 95/51 | 83/57 · 67/23 | 115/101 · 57/31 | yes |
| bigint | 753/118 · 645/62 | 558/78 · 539/52 | 878/92 · 757/34 | yes |
| bigint_u | 797/121 · 705/62 | 554/76 · 531/49 | 886/91 · 769/32 | yes |
| bigint_num | 234/121 · 157/51 | 130/60 · 98/35 | 180/98 · 124/32 | yes |
| float | 478/119 · 411/47 | 271/52 · 234/24 | 687/93 · 565/26 | no |
| double | 519/115 · 450/45 | 319/51 · 271/23 | 732/90 · 593/26 | yes |
| decimal | 439/466 · 379/372 | 302/305 · 251/249 | 513/524 · 460/460 | no |
| year | 132/105 · 82/35 | 82/66 · 43/22 | 97/79 · 60/18 | yes |
| date:string | 348/340 · 291/280 | 252/319 · 215/253 | 363/263 · 317/263 | no |
| date:parts | 230/146 · 177/99 | 217/155 · 191/114 | 163/107 · 121/67 | yes |
| datetime0:string | 498/691 · 438/602 | 273/529 · 244/492 | 503/778 · 445/704 | no |
| datetime0:parts | 400/154 · 345/112 | 270/158 · 240/120 | 610/198 · 538/156 | yes |
| datetime6:string | 562/807 · 508/734 | 293/842 · 267/764 | 568/745 · 508/635 | no |
| datetime6:parts | 417/168 · 376/130 | 314/153 · 285/120 | 351/320 · 323/275 | no |
| timestamp6:string | 554/811 · 500/707 | 294/828 · 266/746 | 576/748 · 508/645 | no |
| timestamp6:parts | 413/171 · 366/130 | 329/160 · 296/124 | 366/333 · 329/292 | no |
| time6:string | 536/542 · 475/491 | 384/509 · 339/356 | 641/524 · 574/464 | no |
| time6:parts | 288/171 · 227/122 | 205/128 · 172/91 | 243/138 · 195/83 | yes |
| varchar | 722/750 · 593/585 | 466/480 · 420/431 | 977/977 · 873/841 | no |
| mixed | 1066/763 · 865/563 | 733/622 · 619/484 | 1221/878 · 1050/673 | yes |

- Cells that miss by a threshold, not by direction: `int` (workerd interpreter 10 and 8 percent), `tinyint` (Node interpreter
  stands in one pass only), `datetime6:parts` and `timestamp6:parts` (workerd interpreter 9 percent in the main pass, 62 in the
  repeat). Binary was faster in every integer, `DOUBLE` and `parts` cell in the main pass.
- `BIGINT` text is dear here (strict digit check, then `BigInt` from a string): 500 to 900 ns against 30 to 120.
- `float` is marked `*`: the text candidate returned wrong values, so its time counts for nothing; correctness decides it.
- Text decoding uses `Buffer`'s `latin1Slice` on Node and Bun (workerd has none), so that text is not handicapped.
- Null gaps (noise): median 0 to 1.5 percent, p95 4 to 5.5, max 18 (workerd).
- Every verdict per runtime, back end and pass is in `results/tables.md`.

## Wire cost

One 8-column mixed row set (`INT, BIGINT, VARCHAR, DECIMAL, DOUBLE, DATETIME(6), DATE, TINYINT`), MySQL 8.4; MariaDB 11.4 is
within 8 to 16 bytes in every column. Bytes are what the client sent and received; `RT` is round trips it waited for.

| rows | text: round trips, bytes out / in | binary, cold | binary, cached | MariaDB prepare+execute in one write |
| --- | --- | --- | --- | --- |
| 1 | 1 RT, 69 / 429 | 2 RT, 83 / 690 | 1 RT, 14 / 378 | 1 RT, 83 / 706 |
| 10 | 1 RT, 70 / 1,483 | 2 RT, 84 / 1,276 | 1 RT, 14 / 964 | 1 RT, 84 / 1,292 |
| 100 | 1 RT, 71 / 12,344 | 2 RT, 85 / 7,437 | 1 RT, 14 / 7,125 | 1 RT, 85 / 7,453 |
| 1000 | 1 RT, 72 / 120,705 | 2 RT, 86 / 68,784 | 1 RT, 14 / 68,472 | 1 RT, 86 / 68,800 |

- MySQL refuses execute-with-the-last-prepared-id (error 1243), so a cold binary statement costs 2 round trips there. MariaDB
  accepts it: 1 round trip, the same bytes as cold binary.
- `COM_STMT_CLOSE` is 9 bytes with no response.
- At 1,000 rows binary receives 57 percent of text's bytes. At 1 row, cold binary receives 1.6 times text's bytes (column and
  parameter definitions twice); cached binary receives 12 percent fewer.

Bytes per row, per type:

| cell (4 columns, 128 rows) | text bytes per row | binary bytes per row |
| --- | --- | --- |
| tinyint | 19 | 10 |
| smallint | 29 | 14 |
| mediumint | 37 | 22 |
| int | 48 | 22 |
| int_u | 47 | 22 |
| bigint | 86 | 38 |
| bigint_u | 86 | 38 |
| bigint_num | 70 | 38 |
| float | 41 | 22 |
| double | 84 | 38 |
| decimal | 61 | 63 |
| year | 24 | 14 |
| date | 48 | 26 |
| datetime0 | 84 | 38 |
| datetime6 | 112 | 54 |
| timestamp6 | 112 | 54 |
| time6 | 74 | 58 |
| varchar | 38 | 40 |
| mixed | 121 | 69 |

## Proposed decision

For P2-T07 (a new decision record decides; this study proposes). This is the frozen rule's output.

| type | MySQL | MariaDB | why | what the driver still needs |
| --- | --- | --- | --- | --- |
| `FLOAT` | binary | binary | text is wrong | nothing |
| `SMALLINT`, `MEDIUMINT`, `INT UNSIGNED`, `BIGINT`, `DOUBLE`, `YEAR` | binary | binary | MySQL: speed; MariaDB: `utf16` | nothing |
| `TINYINT`, `INT` | text | binary | MySQL: speed threshold missed; MariaDB: `utf16` | nothing |
| `DATE`, `DATETIME`, `TIME` | text | binary | MySQL: speed depends on the value model; MariaDB: `utf16` | the value model |
| `TIMESTAMP` | text | binary | MySQL: both fail equally, then speed; MariaDB: binary fails in fewer cases | **a zone gate: neither format reads it safely** |
| `DECIMAL` | text | text | same bytes | on MariaDB, a digit-shape check |
| `BIT`, `BINARY`, `VARBINARY`, `BLOB` | text | text | same bytes | nothing |
| `CHAR`, `VARCHAR`, `TEXT`, `ENUM`, `SET`, `UUID`, `INET6` | text | text | same bytes | refuse a non-utf8 result collation; `CHAR` pad mode is not visible in the result |
| `JSON` | text | text | same bytes | **MySQL: the column definition does not show the character set** |

The protocol is per statement, not per column, so "binary" for a type means: a result that holds it is better read through
`COM_STMT_EXECUTE`, and one with a `FLOAT` column must be, or the statement must cast it (`c + 0e0` printed 16 digits for the
smallest normal double on MySQL, which did not round-trip, so casting is not proven).

One observation beside the rule: a driver that owns the connection and refuses `character_set_results` of `utf16`, `utf32` and
`ucs2` removes finding 3, and then both engines have MySQL's list. It must refuse non-utf8 sets for strings anyway. Behind
ProxySQL it is not told of a change, and only the column definitions show it.

For `TIMESTAMP`: the only safe reading found is a session the driver keeps at `time_zone = '+00:00'`. `SET` by the application
breaks that, and behind ProxySQL the driver is not informed. How to hold it (re-assert, forbid, or select
`UNIX_TIMESTAMP(c)`) is open.

For P13 (prepare policy):

| point | proposal | from |
| --- | --- | --- |
| one-off statements, MySQL | text protocol | binary costs a second round trip |
| repeated statements | prepare once, cache, execute | 1 round trip, 14 bytes out, smaller results |
| MariaDB cold binary | `PREPARE` and `EXECUTE` in one write (id `0xFFFFFFFF`), direct only | 1 round trip; ProxySQL turns the id into an error (FS-07) |
| results with `FLOAT` | binary even when one-off | finding 1 |
| cached statements and `SET` | a setting changed after `PREPARE` does not stale the metadata as negotiated here | finding 8 |

## Method

- **Frozen.** `rules.json` was hashed (`results/rules.sha256`, time in `results/rules.frozen-at.txt`) after smoke runs of the
  runner on MySQL 8.4 only, and before any MariaDB or 9.7 run, any recorded run and any timing. It is unchanged.
- **Reference.** SQL on a direct session with fixed settings (`CAST`, `HEX`, `UNIX_TIMESTAMP`, date parts). `FLOAT` and `DOUBLE`
  use the IEEE value of the inserted literal, because the server's printing is under test.
- **Decoders** (`scripts/lib/codec.ts`): strict text and strict binary see only column definitions and row bytes.
- **Settings:** 8 `sql_mode`/`time_zone` values, 5 `character_set_results`, 2 `collation_connection`, 2
  `div_precision_increment`, 2 mixes (`scripts/lib/profiles.ts`), each applied with `SET` mid-connection.
- **Planted faults:** `bun test ./scripts` (fixed bytes, strict refusals, a signedness fault).

## Reproduce

Needs Docker, Bun 1.5.0 and Node 24 in `work/rt` (`cd work/rt && bun add node-linux-x64@24`), and `bun install` at the root
for workerd.

```sh
cd research/fs-09b
scripts/servers.sh up              # four servers and ProxySQL
bun test ./scripts
bun scripts/run.ts                 # results/correctness.json
bun scripts/dst.ts                 # results/dst.json
bun scripts/expr.ts                # results/expr.json (after run.ts)
bun scripts/bench/capture.ts       # fixtures/
bun scripts/cost.ts                # results/cost.json
scripts/servers.sh down
scripts/bench/run-all.sh           # results/bench.{main,repeat}.*.json
bun scripts/rule.ts                # results/verdict.json, results/tables.md
```

## Deviations

1. The first correctness run selected the `id` column beside the value, so MariaDB's UTF-16 integer failed rows of `BIT` and
   binary strings and put them in binary. The query now selects the value alone; that run was discarded.
2. After the freeze and before the recorded runs: a digit-shape check for `DECIMAL` (the rules already require shape checks) and
   `latin1Slice` for text.
3. A first timing attempt stopped at Node's JSON import rule before measuring anything.
4. FS-09 has three back ends; this study has two (FS-09 found JIT and AOT the same).

## Not verified

- MySQL 26.x innovation, MariaDB 10.x, 11.8, 12.3; other poolers (Hyperdrive, MaxScale, RDS Proxy); ProxySQL with other
  settings or a larger pool; a client's own `SET` surviving a ProxySQL handover.
- `GEOMETRY`, `VECTOR`, `INET4`, `ZEROFILL`, `FLOAT(M,D)`, computed columns (other than the division probe).
- Parameters: only results were studied. TLS, compression, cursors, `CACHE_METADATA` and optional result metadata.
- `utf32` and `ucs2` result sets (only `utf16` ran); they are expected to behave like it.
- Latency and throughput end to end; allocations; decode to any value model other than the two named.
- Why ProxySQL keeps the backend after `SET div_precision_increment`: observed, not traced.

## Not done (proposed extras)

- A zone gate for `TIMESTAMP` under a pooler; the cost of `UNIX_TIMESTAMP(c)` rewrites.
- Speed with `Date` or `Temporal` values, which would settle the temporal split.
