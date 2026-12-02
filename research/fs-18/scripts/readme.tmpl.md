# FS-18: is client-side parameter interpolation ever safe on the MySQL-family text protocol?

**Research code. No safety claim.** Everything under `interp/` is study code: it is never exported from `src/`, nothing in
`src/` imports it, and nothing here says that any interpolator is safe. This folder changes no OKDriver source, no gate, no ADR
(ADR 035 is not edited; a later ADR will do that) and no root tooling. Spec area: none yet. Feature record: none (research).
It makes no claim about speed.

Base: `origin/main` at `874b3909f95b0e115f9721fdae7a073dd577360c`. The wire library in `wire/` is a copy of
`research/fs-07/wire/` at `3e2fc81942f6e4006eb96361cf7fa1341131d68e` (the FS-07 merge commit), with four small additions listed
under "What was built". Nothing is imported across study folders.

Question (roadmap row FS-18, verbatim): *Is client-side parameter interpolation ever safe on the MySQL-family text protocol?*
Prototype: *Interpolator bound to the negotiated character set and SQL mode, attacked by a fuzzer across NO_BACKSLASH_ESCAPES,
ANSI_QUOTES, multibyte character sets, every data type and mid-session mode changes.* Measurement: *Any input that changes
statement structure; equality of stored values with server-side binding on a direct connection.* Decision rule: *Adopt only as an
explicit opt-in, and only with zero structural breaks and reliable tracking of session state; otherwise Reject, and the profile
has no parameterised queries.*

## Findings in short

1. **No structural break in the fuzz cells.** {{fact:fuzzCasesAll}} cases (4 servers × 2 string strategies × {{fact:fuzzPerServerStrategy}}), across `NO_BACKSLASH_ESCAPES`,
   `ANSI_QUOTES`, both, and neither, seven character sets (utf8mb4, latin1, binary, gbk, big5, sjis, cp932) and every type: **{{fact:fuzzStructuralAll}}** `parse_error`, `extra_statement` or `shape`
   events, with the session state read back from the server before each statement. That is a bound for this fuzzer and this oracle, not a proof.
2. **The OK packet's session-state tracking is not enough, on all four servers.** A tracker that sets `session_track_system_variables` and follows the OK packets had `sql_mode` and the client
   character set right after every step in only {{fact:okPct_mysql}} (MySQL) and {{fact:okPct_mariadb}} (MariaDB) of 1,500 random mutation sequences; with a re-read after every ERR packet and
   after a connection reset, {{fact:hardPct_mysql}} and {{fact:hardPct_mariadb}}. When the `escape` strategy used that stale state, {{fact:okProbe_mysql}} (MySQL) and {{fact:okProbe_mariadb}}
   (MariaDB) of 12,000 injection probes changed statement structure (hardened: {{fact:hardProbe_mysql}} and {{fact:hardProbe_mariadb}}). Reading the state back before each statement (`poll`): 0.
3. **Where it falls short** (probe results below): `sql_mode` is not in any server's default tracked list; the handshake OK packet carries no state on MySQL and MariaDB 10.11 and
   carries the default list on MariaDB 11.8, before `init_connect` has run; a stored routine restores `sql_mode` and the character sets when it returns, so the OK packet reports the
   restored values, but a routine that changes state, returns a row set and then fails leaves the tracker at the intermediate value, because an ERR packet carries no state; a routine
   can switch `session_track_system_variables` off, after which later changes are not reported at all; `COM_RESET_CONNECTION` reports nothing.
4. **The `NO_BACKSLASH_ESCAPES` bit in the OK packet's status flags is not a way out.** It is present on every OK packet and independent of the tracking list, and it equalled the actual
   mode in {{fact:flagStepPct_mysql}} (MySQL) and {{fact:flagStepPct_mariadb}} (MariaDB) of steps, but it stayed set after a stored routine that sets the mode and the server restores it, until
   the next assignment of `sql_mode`, and an ERR packet carries no status flags. It says nothing about `ANSI_QUOTES` or the character set. Taking the mode from the flag and the rest from
   OK-packet tracking got all three right in {{fact:flagCombinedPct_mysql}} and {{fact:flagCombinedPct_mariadb}} of sequences, against {{fact:okFlagsPct_mysql}} and {{fact:okFlagsPct_mariadb}} for the `ok` tracker alone.
5. **The `hex` strategy did not break structure even with stale state** ({{fact:okProbeHex_mysql}} and {{fact:okProbeHex_mariadb}} probe breaks with the `ok` tracker): a stale character set
   makes the value wrong, not the statement. It refuses {{fact:refusedHexPct}} of the fuzz cases (templates with a backslash or a non-ASCII byte, text that is not well-formed in the
   character set) against {{fact:refusedEscapePct}} for `escape`. The frozen rule still counts its tracking gate.
6. **Value equality with server-side binding is not complete** (mismatches in {{fact:vmEscape_mysql}} fuzz cases on MySQL and {{fact:vmEscape_mariadb}} on MariaDB for `escape`; {{fact:vmHex_mysql}} and
   {{fact:vmHex_mariadb}} for `hex`). They are different in kind on the two profiles (table below) and do not gate the rule.
7. **All four planted faults were caught by name on all four servers.** The three interpolator faults broke structure only in the cells they concern, with zero breaks from the correct interpolator in the same cells; the stale-mode tracker fell below 100% on the tracking gate and broke structure in the probes.
8. **Verdict of the frozen rule**: for both profiles, opt-in is possible only in configurations that read the session state back before each statement (`escape + poll`, `hex + poll`).
   The default configuration (`escape` with OK-packet tracking) fails on every server. `poll` passes the tracking gate by construction, because it does not track, it reads; the rule
   does not test what that costs or what happens between the read and the statement. See the proposed decision tables.

## The rule, frozen first

`rules.json` was written before any fuzz, mutation or plant run (`frozenAt` {{fact:frozenAt}}) and is applied by
`scripts/apply-rules.ts`, which refuses a result file that carries another rules hash or started before `frozenAt`. The rule, as
frozen: a configuration passes on a server only if the budget was reached, there were **0 structural breaks** over the stated
fuzz budget, **0 structural breaks** in the probes that follow the mutation sequences, and the tracked session state equalled the
server's actual state in **100%** of the mutation sequences. A profile can have an opt-in only if some configuration passes on
every server of the profile; otherwise the verdict is Reject. A configuration is a string strategy (`escape`, `hex`) and a state
source (`ok`, `ok-hardened`, `poll`).

Budget, stated per server: {{fact:fuzzPerServerStrategy}} fuzz cases per strategy (28 cells of SQL mode × character set, 1,500
cases each, split over three routes into the cell), {{fact:sequencesPerServer}} mutation sequences of one to six steps, eight probe
cases per sequence, tracker and strategy. **Zero breaks over a budget is a bound, not a proof**: it says that this fuzzer, with this
oracle, on these four servers, found none in that many cases. It does not say that none exist.

The rule was tried on a toy before any server result existed (`scripts/toy.ts`, results in `results/toy/summary.json`). The toy has
its own lexer as oracle, a correct and a one-hole interpolator and trackers that are right, 99% right, or stale; the synthetic results
use the real result schema and the real verdict function. All eight scenarios got the verdict they had to get:

{{table:toy}}

## What was built

```
wire/        copy of research/fs-07/wire (3e2fc81). Added: Connection.sessionLog (every session-state entry of every OK packet and
             result-set terminator, in order) and errSeen; Connection.queryAllBytes (COM_QUERY with exact bytes, for non-UTF-8
             client charsets); StrBytes (a string parameter whose bytes are in the client charset) and Dbl (always a DOUBLE) for
             COM_STMT_EXECUTE; the prepare path takes bytes. Nothing else changed.
interp/      RESEARCH CODE. charset.ts (multibyte rules), core.ts (template scanner, escaping, hex literals, literals per type,
             the Interpolator), mysql.ts and mariadb.ts (one interpolator per profile), state.ts (state trackers), faults.ts (planted faults)
scripts/     servers.sh and servers.json, lib.ts, cases.ts, oracle.ts, ops.ts, fuzz.ts, mutation.ts, verdict.ts, apply-rules.ts, toy.ts,
             check-plants.ts, oracle-probe.ts, tracking-probe.ts, record-servers.ts, compact-results.ts, report.ts, build-readme.ts,
             run-all.sh, readme.tmpl.md (the README with its tables left as markers)
results/     committed result files; every table below is printed by scripts/report.ts from them
rules.json   the frozen rule
```

**The interpolators.** One per profile, built from the session's tracked state: the client character set, the connection character
set and `sql_mode`. They differ only in profile data: the sql_mode tokens that imply `ANSI_QUOTES` (MySQL lists `ANSI` expanded;
MariaDB prints `ANSI`, `ORACLE` and the legacy composites next to their parts) and, in principle, the character-set list (both take
the same seven). A template is scanned the way the server's lexer skips literals, identifiers and comments: backslash escapes
unless `NO_BACKSLASH_ESCAPES`, `"` as an identifier delimiter under `ANSI_QUOTES`, multibyte characters consumed as units, executable
comments refused. Values are written by type: `NULL`, `1`/`0`, integers (a bigint range-checked to −2⁶³..2⁶⁴−1, an unsafe `number`
refused), floats as `toExponential()` (non-finite refused), bytes as `X'..'`, decimals matched against a strict pattern and written
as a quoted string (server-side binding sends them as strings), dates, times and JSON as text. Text has two strategies:

- `escape`: `'..'` with `mysql_real_escape_string`'s rules (backslash escapes; the lead byte of an incomplete multibyte character is
  escaped; valid multibyte characters are copied) or, under `NO_BACKSLASH_ESCAPES`, quote doubling. It needs the tracked `sql_mode`
  and client character set.
- `hex`: `_<charset> X'..'`. It needs only the client character set (for the introducer), its template scanner is mode-free (it refuses
  templates with a backslash or a non-ASCII byte), and it refuses text that is not well-formed in the character set.

Anything the interpolator cannot do it refuses with a typed error before any SQL is sent (`refused` in the tables); it never guesses.
The multibyte tables in `interp/charset.ts` were written from my understanding of the servers' ctype rules; no server source was
copied. The fuzzer is what tests them.

**State trackers** (`interp/state.ts`): `poll` reads `@@sql_mode` and the character sets before each statement; `ok` reads them once, sets
`session_track_system_variables='sql_mode,character_set_client,character_set_connection'` and follows the OK packets; `ok-hardened` is
`ok` plus a re-read (and a re-assert of the tracking list) after every ERR packet and after `COM_RESET_CONNECTION`.

## The oracle

The brief names statement digests and the general log as candidates. I examined both on all four servers (`scripts/oracle-probe.ts`,
`results/oracle/`), and used neither alone.

**Used: the server's own statement events** (`performance_schema.events_statements_history`, per thread). For each statement the
server reports an event name (its own classification of the parsed statement: `statement/sql/select`, `.../insert`, `.../set_option`,
`.../drop_table`, and `statement/sql/error` when the parser rejects the text), a digest text (the server's own normalisation of the
token stream it parsed) and an error number. A statement text that is not the placeholder statement shows as a different number of
events (an extra statement), a different event name or digest text (a different shape), or a `statement/sql/error`. The reference is
the placeholder statement as the parser sees it: the same template with benign, hand-written literals of the same kind and sign
(`'a'`, `1`, `X'61'`, ...), since a placeholder and a literal both digest to `?`. The reference is built from the template's parts, not
from my scanner, so a scanner mistake cannot hide in both sides.

What the digest does and does not see (oracle probe, from the committed files):

{{table:oracleDigests}}

The digest also collapses a value list of literals, so it cannot see how long the list is:

{{table:oracleLists}}

So an injection that only adds rows to a `VALUES` list or members to an `IN` list has the same digest as the placeholder statement. The
oracle covers this blind spot only partly: for INSERT templates a different number of affected or stored rows than server-side binding
counts as a `shape` break; an `IN` list that grew would show only as a different result set (a `value_mismatch`, not gating). That is a
limit of the instrument and one reason zero breaks is a bound.

**Examined, not used as the oracle: the general log.** It records text, not parse. MySQL splits a multi-statement `COM_QUERY` into one
`Query` row per statement; MariaDB logs one row for the whole text, so the two servers cannot share a rule. For `COM_STMT_EXECUTE` it
logs the server's rendering of the bound values, which is useful to read but not a parse. It is off during the runs (it slowed the
servers) and on in the probe:

{{table:oracleMulti}}

Also from the probe: MySQL 8.4 and both MariaDB servers give no digest for the prepared-statement events (MySQL 9.7 does), so the bound path is compared by its
effects, not by digest; `STATEMENT_DIGEST_TEXT()` exists only on MySQL and cannot take a `?`; MariaDB reports the digest of the first statement
for every statement of a multi-statement text, so there the event names and the count carry the evidence.

{{table:oraclePrepared}}

Normalisation, applied to both sides, found by the probe and the pilot: `(_charset) ` (the introducer the `hex` strategy adds) is dropped,
MariaDB's `(unknown)` for `X'..'` becomes `?`, and any parenthesised list of only `?`, commas and `...` becomes `(...)` (the server collapses
a list of plain literals but not a list with an introducer in it).

**Structural break classes** (frozen in `rules.json`): `parse_error`, `extra_statement`, `shape`. A `parse_error` is the server's own
`statement/sql/error` event for the interpolated text when the placeholder statement parses.

**Value equality.** Each fuzz case runs twice on the same session: once as interpolated text, once through `COM_STMT_PREPARE` and
`COM_STMT_EXECUTE` with the same values (strings as `VAR_STRING` bytes in the client charset, bytes as `BLOB`, integers as `LONGLONG`,
floats as `DOUBLE`, decimals, dates, times and JSON as strings). Each path runs inside `BEGIN`..`ROLLBACK`. The stored rows are read back
with constant SQL (`SELECT id, HEX(v)` or `CAST(v AS CHAR)`), which does not go through the interpolator, and the two snapshots are
compared; read templates compare the result rows. Both paths failing counts as equal. A mismatch is a `value_mismatch`; it is reported and
does not gate the rule.

## What was run

Servers (resolved on the day; Docker Hub did not rate-limit, no mirror was needed). Containers started with `scripts/servers.sh up`:
`performance_schema` statement history of 200 events per thread, 8192-byte SQL text and digest, throwaway root password on 127.0.0.1,
`innodb_flush_log_at_trx_commit=0` (speed), binary log off on MySQL, general log off during the runs.

{{table:servers}}

- **Fuzz cells** (`scripts/fuzz.ts`): 4 SQL-mode cells (`default` is the server's own default `sql_mode`; `NO_BACKSLASH_ESCAPES`, `ANSI_QUOTES` and
  both are added to that default) × 7 character sets (`utf8mb4`, `latin1`, `binary`, `gbk`, `big5`, `sjis`, `cp932`) × 3 routes into the
  state (handshake collation; `SET NAMES`; `SET character_set_client` alone, so client and connection charsets differ). Cases come from a
  seeded generator (the same sequence on every server): write cases for every type (strings, bytes, integers, bigint and unsigned bigint,
  decimals, floats, dates, times, datetimes, JSON, booleans, NULL), read cases (`=`, `OR`, `IN`, `LIKE`, `LIMIT`, `CAST`), scanner cases (a `?` in a
  string, a comment or a quoted identifier; backslash and `ANSI_QUOTES` forms) and updates. Text values are built from benign words, quote and
  comment fragments, injection payloads, and per character set: valid characters whose trail byte is `0x5C`, a lead byte followed by a quote
  (`0xBF27` and friends), lone lead bytes, invalid UTF-8 (overlong quote and backslash, truncated sequences). `CLIENT_MULTI_STATEMENTS` is on, the
  worst case. State comes from `poll`, so a break in a cell belongs to the interpolator and not to the tracker.
- **Mutation sequences** (`scripts/mutation.ts`): random sequences of the operations listed in `rules.json` (`SET sql_mode`, `SET NAMES`, `SET
  character_set_client`/`_connection`, stored procedures that set the mode or the charsets directly, through `PREPARE`/`EXECUTE`, or change state and
  then fail, a procedure that switches session tracking off, `PREPARE`/`EXECUTE` of a `SET` outside any procedure, a two-`SET` multi-statement text,
  `COM_RESET_CONNECTION`). After every step each tracker's state is compared with `@@sql_mode`, `@@character_set_client` and
  `@@character_set_connection` read back from the server. After every sequence, probes (injection payloads including `0x955C27` and `0xBF27`) are
  interpolated with each tracker's state, under each strategy, and run through the oracle: that is where a stale state turns into structural breaks.
- **Tracking probe** (`scripts/tracking-probe.ts`): one mechanism at a time, what the OK packets reported against what the server says afterwards.
- **Planted faults** (`scripts/check-plants.ts`).

## Results

### Structure: fuzz cells

{{table:fuzz}}

`refused` is the interpolator declining the input before sending anything (invalid decimals, integers out of range, non-finite floats and, for `hex`,
templates it cannot scan mode-free and text that is not well-formed in the character set):

{{table:refused}}

No cell, strategy or server had a structural break. The MySQL servers (8.4.13 and 9.7.4) and the MariaDB servers (10.11.20 and 11.8.10) gave the same counts of cases and refusals because the
case sequence is seeded by cell, not by server. Zero breaks here is a bound over this case budget; the oracle's blind spots (list collapse, see "The oracle") apply.

### Value equality with server-side binding

These are mismatches in cases with equal structure; they do not gate the rule. Grouped by template family and by how the two paths differ
(the numbers are cases, summed over all cells of the server):

{{table:valueMismatch}}

What the rows say, read with the server error numbers (the messages are the servers' own, read by hand on MySQL 8.4 and from `perror` on MariaDB): **3854** (MySQL) is `Cannot convert string ... from binary to utf8mb4`,
raised when a hex literal (bytes) is compared with a text column; the bound path accepts the same bytes as a `BLOB` parameter. **3988** (MySQL) is `Conversion from collation big5_chinese_ci into
utf8mb4_0900_ai_ci impossible for parameter`; I reproduced it by hand with the ill-formed big5 bytes `955C27` bound as a string parameter while the interpolated literal went through. **3144** is
`Cannot create a JSON value from a string with CHARACTER SET 'binary'` on the bound path. **1300** (MariaDB) is `Invalid ... character string`; **1366** is `Incorrect string value`;
**1406** is the server's `Data too long` error (seen in a hand check with an sjis lone lead byte); **1267** and **1270** are collation-mix errors with an introducer literal. In the retained samples of
the `hex` strategy on MariaDB, every case where both paths succeed with different values is on the route where the client and the connection character sets differ (`SET character_set_client` alone),
which fits an introducer literal keeping its own character set while a bound string is converted to the connection character set; I did not split every row by route. `-0` has no float literal.
None of these is a structural break by the oracle, and none gates the rule.

### Session-state tracking

What the servers report by default, and what an `init_connect` of a non-SUPER user does to the starting state:

{{table:trackingDefaults}}

One mechanism at a time: what the OK packets reported (per step, only the three variables the interpolator needs) and what the server said afterwards. {{fact:trackingProfileNote}}

{{table:trackingMechanisms}}

Reading the table: the default tracked list has no `sql_mode`, so an interpolator that wants it must change the list itself; a `SET sql_mode` under the default list reports nothing. A stored
procedure that does `SET sql_mode` or `SET NAMES` and returns has its changes undone by the server on exit, and the OK packet reports the restored values (so a routine alone does not leave
stale state). The routine that changes state, returns a row set and then fails reports the intermediate value in the row set's terminator, and the final state is restored without any packet
saying so. A routine that sets `session_track_system_variables=''` persists past the routine and silences every later report, including the client's own `SET sql_mode`. `COM_RESET_CONNECTION`
returns the state to the server defaults and the tracking list to the global one, and reports nothing. An `init_connect` of the server runs after the handshake's OK packet: on MariaDB 11.8 that
packet reports the defaults (`utf8mb4`), the state after connect was `gbk` and `ANSI_QUOTES,NO_BACKSLASH_ESCAPES`; on MySQL and MariaDB 10.11 the handshake OK reports nothing, so the first read is the
only source of the starting state.

Mutation sequences, per tracker (`equal` = the tracked value equals the server's value after every step of the sequence):

{{table:tracking}}

Which operations left a tracker wrong:

{{table:divergence}}

The status flags of the OK packet (`SERVER_STATUS_NO_BACKSLASH_ESCAPES`, bit 0x0200), measured on the same sequences after the frozen rule was written; an observation, not a rule input:

{{table:statusFlag}}

Probes run with each tracker's state, checked by the oracle against the server's actual state:

{{table:probes}}

`ok` and `ok-hardened` broke structure with the `escape` strategy when the state it used was stale at the moment of use (the retained samples all show a tracked mode or character set that differs from the server's). `hex` has no structural break in any of these
probes, but its probes with stale state show more value mismatches than with polled state (the `value mismatches` column). `poll`: no structural break in any probe, as the fuzz cells.

### Planted faults

Each fault is a deliberately wrong interpolator or tracker that the fuzzer has to catch by name (`scripts/check-plants.ts`; the
fuzz cells for the plants use 300 cases per cell and one strategy; the stale-mode plant uses 600 sequences):

{{table:plants}}

Each plant fails by name in `scripts/check-plants.ts`: `CAUGHT plant:<name> on <server>`. The three interpolator plants break only in the cells the fault concerns (all `NO_BACKSLASH_ESCAPES`
cells; all gbk cells; all `ANSI_QUOTES` cells) and nowhere else, and the correct interpolator has no break in those cells. The first version of the addslashes plant also broke under
`NO_BACKSLASH_ESCAPES` in other character sets because its non-gbk branch was wrong; that was fixed and the plant re-run on all four servers (listed under "Defects the instruments had").
With `CLIENT_MULTI_STATEMENTS` off the `extra_statement` class turns into `parse_error`, and the break counts stay the same (observation run, one cell per fault):

{{table:multiOff}}

### Verdict of the frozen rule

{{table:verdict}}

Per configuration:

{{table:verdictConfigs}}

## Reproduce

```bash
scripts/servers.sh up                 # Docker daemon needed; mirror.gcr.io/library/<image> if Docker Hub rate-limits
bun scripts/record-servers.ts
bun scripts/toy.ts                    # the rule on a toy, no server
scripts/run-all.sh my84               # and my97, ma1011, ma118: fuzz, mutation, plants, one server after the other
for s in my84 my97 ma1011 ma118; do bun scripts/oracle-probe.ts $s; bun scripts/tracking-probe.ts $s; done
bun scripts/apply-rules.ts && bun scripts/check-plants.ts && bun scripts/report.ts && bun scripts/build-readme.ts
bunx tsc -p research/fs-18/tsconfig.json
```

Every report script reads only the committed `results/` files. Scratch output goes to the ignored `work/`.

## Decisions beyond the brief

- Two string strategies (`escape`, `hex`) and three state sources (`ok`, `ok-hardened`, `poll`), so the verdict is per configuration; the frozen rule says a profile passes if any configuration passes on every one of its servers. The `hex` strategy and `ok-hardened`/`poll` are my additions to the brief's single interpolator.
- Fuzz cells use polled state, so a break in a cell is the interpolator's; tracking is judged in the mutation gate, whose probes carry each tracker's state into the oracle.
- The oracle is the server's statement events with a hand-written canonical statement as reference (see "The oracle"); `statement/sql/error` counts as `parse_error`.
- Budgets: 1,500 cases per cell (500 per route), 28 cells, 1,500 sequences, 8 probes per sequence, tracker and strategy; plants 300 per cell and 600 sequences (the plant sequence count is not in `rules.json`).
- Servers resolved to `mysql:8.4` (8.4.13), `mysql:9.7` (9.7.4), `mariadb:10.11` (10.11.20), `mariadb:11.8` (11.8.10). Their digests differ from FS-07's pins for the same series (MariaDB has newer patch builds). Docker was started by hand with `dockerd`; Docker Hub did not rate-limit.
- `decimal` is written as a quoted string, to match server-side binding of decimals as strings; `-0` has no float literal and is a known value mismatch; floats go out as `toExponential()`.
- The interpolators refuse rather than guess (unknown character set, non-finite floats, unsafe integers, ill-formed text under `hex`, templates `hex` cannot scan mode-free).
- `CLIENT_MULTI_STATEMENTS` was on for all fuzzing (the worst case); an observation run with it off is in the plants section.
- Each fuzz path runs inside `BEGIN`..`ROLLBACK`, on the same session; after a structural break the session and the tables are rebuilt.
- The general log was switched off during the runs (it slowed the servers) and on for the oracle probe.
- The NO_BACKSLASH_ESCAPES status-flag measurement was added to the mutation gate after the first full run, as an observation outside the frozen rule; the four mutation files were re-run once with it and the numbers that existed before were unchanged.
- `scripts/compact-results.ts` cuts the illustrative samples in the committed result files to two per cell so the folder stays under 2 MB; counts are untouched.
- Result files carry the sha256 of `rules.json`; the first pilot runs (small, discarded, in the ignored `work/`) preceded the recorded runs and are the source of the instrument fixes listed below.

## Not verified here

- **Other servers**: MySQL 8.0 and 26.10, MariaDB 10.6, 11.4, 12.3 and 13.0 (members of FS-07's matrix) were not run; neither were Percona Server, Aurora or any fork.
- **ProxySQL and other proxies** (MaxScale, Vitess, TiDB, SingleStore, RDS Proxy, Hyperdrive): a proxy can pool, multiplex, rewrite or swallow the session state and the OK packets this study reads. Nothing here says what they do.
- **Hosted services** (RDS, Aurora, Cloud SQL, PlanetScale and the like): their `sql_mode`, `init_connect`, character-set and tracking defaults are not known here.
- Character sets beyond the seven (utf8mb3, gb18030, euckr, eucjpms, ujis, others); `sql_mode` flags beyond `NO_BACKSLASH_ESCAPES` and `ANSI_QUOTES` in the fuzz cells (other modes appear only as mutation steps); statements outside the template catalogue (DDL, identifiers, `ORDER BY`, `LIKE ... ESCAPE`, stored-routine arguments, `LIMIT` with expressions); other client libraries; TLS and compression; concurrent use of one connection.
- That the oracle sees every structural change: the digest collapses lists of literals, so an injection that only lengthens a list is seen only through effects (INSERT row counts), and not at all in a result set that happens to be equal.
- Timing and speed: no claim is made about what polling the state costs.

## Defects the instruments had

- **First pilot, own events counted as the statement's**: my read-back queries carried the marker comment after `SELECT`, not first, so the filter missed them and every case showed an extra event. Marker moved to the front.
- **Digest collapse**: a list of plain literals digests to `(...)`, a list with an introducer in it does not, so the `hex` strategy looked like a `shape` break on every `VALUES` and `IN`. Added a normalisation of any parenthesised list of `?` and commas.
- **Digest forms**: MariaDB writes `(unknown)` for `X'..'`; both servers write `(_charset)` for an introducer; the digest of a signed number differs between servers (`- ?` on 8.4, 10.11 and 11.8, `?` on 9.7). Handled by a canonical statement with the same sign and by the normalisation.
- **MariaDB's statement history was empty** until the `events_statements_current` consumer was on (the `history_long` consumer alone records nothing); the default history of 10 events per thread lost events on both families; both were set at start-up.
- **MariaDB digests of multi-statement text**: the second and third statement carry the first statement's digest text; there the event names and the event count carry the evidence.
- **`STATEMENT_DIGEST_TEXT()`** cannot take a `?` and does not exist on MariaDB, so the placeholder statement's digest comes from a canonical statement.
- **Interpolator defect found by the fuzzer**: the `hex` strategy's well-formedness check accepted single bytes `0x80..0xFF` in big5 and gbk (and sjis outside the katakana), so the server answered `Invalid big5 character string` at parse time and the oracle counted a `parse_error`. Fixed (`singleOk` in `interp/charset.ts`) before the recorded runs.
- **Interpolator defect**: decimals were first written as bare numbers, which differ from server-side binding of a string (`.5` against `0.5`); now quoted.
- **Planted fault 2** (addslashes under gbk) first took the wrong branch under `NO_BACKSLASH_ESCAPES` in the other character sets (raw bytes), so it also broke outside gbk; fixed and re-run on all four servers.
- **Toy**: its lexer did not know hex literals (every `hex` scenario failed), and the "missing cell" scenario removed the cell for the first strategy only; both fixed.
- **My own wrong premise**: I expected a stored routine to leave stale `sql_mode` and character-set state behind. It does not (the server restores them); the hidden mutations that do leave stale state are the routine that switches tracking off, the change-then-fail routine, `PREPARE`/`EXECUTE` of a `SET`, and the reset.
- **A misleading probe table**: the first general-log probe matched only the last statement of the multi-statement text, which made MySQL look like it logged one row; it now counts the rows carrying a marker (MySQL 3, MariaDB 1).
- The general log being on slowed the first part of the first run on the MySQL servers; switched off mid-run, with no effect on any counted result.
- Known limits, not fixed: the digest oracle's list blind spot; a sample's `events` can be cut to three by `compact-results.ts`; `-0` cannot be written as a float literal.

## Observations on locked decisions

ADR 035 ("No client-side parameter interpolation by default ... opt-in only if FS-18 proves it safe"):

- This folder does not prove safety and says so at the top. It gives a bound over a stated budget and the frozen rule's result per profile. For both profiles the default configuration (OK-packet tracking) fails the rule on all four servers, which is consistent with a capability error as the default.
- The question the rule answers is narrower than "is it safe": it counts structural breaks seen by this oracle and compares tracked state with actual state. `poll` satisfies the tracking gate by reading instead of tracking, and the rule does not look at the round trip it adds, at pipelined statements written before the read, or at a connection used by several tasks.
- The `hex` strategy needs only the client character set and had no structural break even with stale state; the rule's tracking gate still applied to it. Whether the gate should depend on what a strategy needs is a rule question for a later ADR.
- Value equality is measured and reported but is not a rule input; the mismatch classes differ between the profiles.

ADR 045 (MySQL and MariaDB share one family library):

- Decision 1 lists "OK and ERR parsing and session-state tracking" as shared. What the tracking reports is shared in form and differs in data: the default tracked lists differ (MariaDB 11.8 adds `redirect_url`), only MariaDB 11.8 puts state in the handshake OK packet among these four servers, and that state is stale after `init_connect`.
- The two interpolators are the same code with profile data (which `sql_mode` tokens imply `ANSI_QUOTES`). On the four servers the fuzz and tracking counts are identical within each profile (8.4 and 9.7; 10.11 and 11.8); the value-equality differences are per profile. By ADR 045's sharing test ("used unchanged by both profiles on every server in the matrix") the interpolation core passes, the value-equality behaviour does not.
- ADR 045 says parameters on this family go only through `COM_STMT_EXECUTE`. Nothing here contradicts it; the bound path is the comparison path.
- ADR 045 decision 6 and ADR 018 (pipelining): a statement text built from tracked or polled state cannot be written before the reply to an earlier state-changing statement has been read. This was not measured.
- The matrix here is four servers, not ADR 045's nine; no supported-version decision follows.

## Proposed decision

Nothing is decided here. A later ADR decides; these tables only say what the evidence in this folder would allow.

**MySQL** (8.4.13 and 9.7.4 tested)

| configuration | frozen-rule result | preconditions that would apply |
| --- | --- | --- |
| `escape` + OK-packet tracking (the default configuration) | fails on both servers (tracked state right in {{fact:okPct_mysql}} of sequences; {{fact:okProbe_mysql}} probe breaks) | Reject for this configuration |
| `escape` + OK-packet tracking with re-read after ERR and reset | fails ({{fact:hardPct_mysql}}; {{fact:hardProbe_mysql}} probe breaks) | Reject for this configuration |
| `escape` + state read back before each statement | passes on both servers: 0 breaks in {{fact:fuzzPerServerStrategy}} fuzz cases and in 12,000 probes each | explicit opt-in only; one extra round trip per interpolated statement (not measured); no statement written ahead of an unread reply that may change the mode or the character set; one task per connection; unknown character sets refused; the bound is this budget and this oracle; known value differences from binding (table above) accepted by the caller |
| `hex` + state read back before each statement | passes on both servers | as above, plus: templates with a backslash or a non-ASCII byte are refused, ill-formed text is refused, introducer literals keep their own character set |
| any `ok` tracker with `hex` | fails only the tracking gate ({{fact:okHexPct_mysql}} and {{fact:hardHexPct_mysql}} for the client character set); no structural break in the probes | Reject by the frozen rule as written |

**MariaDB** (10.11.20 and 11.8.10 tested)

| configuration | frozen-rule result | preconditions that would apply |
| --- | --- | --- |
| `escape` + OK-packet tracking (the default configuration) | fails on both servers (tracked state right in {{fact:okPct_mariadb}} of sequences; {{fact:okProbe_mariadb}} probe breaks) | Reject for this configuration |
| `escape` + OK-packet tracking with re-read after ERR and reset | fails ({{fact:hardPct_mariadb}}; {{fact:hardProbe_mariadb}} probe breaks) | Reject for this configuration |
| `escape` + state read back before each statement | passes on both servers: 0 breaks in {{fact:fuzzPerServerStrategy}} fuzz cases and in 12,000 probes each | explicit opt-in only; same preconditions as for MySQL; `ORACLE` and the legacy composite modes are read as implying `ANSI_QUOTES`; MariaDB 11.8's handshake OK packet state must not be used as the starting state |
| `hex` + state read back before each statement | passes on both servers | as above, plus the `hex` limits |
| any `ok` tracker with `hex` | fails only the tracking gate ({{fact:okHexPct_mariadb}} and {{fact:hardHexPct_mariadb}}); no structural break in the probes | Reject by the frozen rule as written |

If no configuration that reads the state before each statement is acceptable, the rule's "otherwise" applies to both profiles: Reject, and the profile has no parameterised queries through interpolation.
