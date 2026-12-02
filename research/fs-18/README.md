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

1. **No structural break in the fuzz cells.** 336,000 cases (4 servers × 2 string strategies × 42,000), across `NO_BACKSLASH_ESCAPES`,
   `ANSI_QUOTES`, both, and neither, seven character sets (utf8mb4, latin1, binary, gbk, big5, sjis, cp932) and every type: **0** `parse_error`, `extra_statement` or `shape`
   events, with the session state read back from the server before each statement. That is a bound for this fuzzer and this oracle, not a proof.
2. **The OK packet's session-state tracking is not enough, on all four servers.** A tracker that sets `session_track_system_variables` and follows the OK packets had `sql_mode` and the client
   character set right after every step in only 66.27% (MySQL) and 67.47% (MariaDB) of 1,500 random mutation sequences; with a re-read after every ERR packet and
   after a connection reset, 90.00% and 89.80%. When the `escape` strategy used that stale state, 459 (MySQL) and 448
   (MariaDB) of 12,000 injection probes changed statement structure (hardened: 218 and 221). Reading the state back before each statement (`poll`): 0.
3. **Where it falls short** (probe results below): `sql_mode` is not in any server's default tracked list; the handshake OK packet carries no state on MySQL and MariaDB 10.11 and
   carries the default list on MariaDB 11.8, before `init_connect` has run; a stored routine restores `sql_mode` and the character sets when it returns, so the OK packet reports the
   restored values, but a routine that changes state, returns a row set and then fails leaves the tracker at the intermediate value, because an ERR packet carries no state; a routine
   can switch `session_track_system_variables` off, after which later changes are not reported at all; `COM_RESET_CONNECTION` reports nothing.
4. **The `NO_BACKSLASH_ESCAPES` bit in the OK packet's status flags is not a way out.** It is present on every OK packet and independent of the tracking list, and it equalled the actual
   mode in 91.71% (MySQL) and 91.80% (MariaDB) of steps, but it stayed set after a stored routine that sets the mode and the server restores it, until
   the next assignment of `sql_mode`, and an ERR packet carries no status flags. It says nothing about `ANSI_QUOTES` or the character set. Taking the mode from the flag and the rest from
   OK-packet tracking got all three right in 58.07% and 59.33% of sequences, against 67.27% and 68.67% for the `ok` tracker alone.
5. **The `hex` strategy did not break structure even with stale state** (0 and 0 probe breaks with the `ok` tracker): a stale character set
   makes the value wrong, not the statement. It refuses 18.09% of the fuzz cases (templates with a backslash or a non-ASCII byte, text that is not well-formed in the
   character set) against 6.34% for `escape`. The frozen rule still counts its tracking gate.
6. **Value equality with server-side binding is not complete** (mismatches in 1,420 to 1,448 fuzz cases on MySQL and 23 to 86 on MariaDB for `escape`; 1,101 and
   195 for `hex`). They are different in kind on the two profiles (table below) and do not gate the rule.
7. **All four planted faults were caught by name on all four servers.** The three interpolator faults broke structure only in the cells they concern, with zero breaks from the correct interpolator in the same cells; the stale-mode tracker fell below 100% on the tracking gate and broke structure in the probes.
8. **Verdict of the frozen rule**: for both profiles, opt-in is possible only in configurations that read the session state back before each statement (`escape + poll`, `hex + poll`).
   The default configuration (`escape` with OK-packet tracking) fails on every server. `poll` passes the tracking gate by construction, because it does not track, it reads; the rule
   does not test what that costs or what happens between the read and the statement. See the proposed decision tables.

## The rule, frozen first

`rules.json` was written before any fuzz, mutation or plant run (`frozenAt` 2026-12-02T12:24:56Z) and is applied by
`scripts/apply-rules.ts`, which refuses a result file that carries another rules hash or started before `frozenAt`. The rule, as
frozen: a configuration passes on a server only if the budget was reached, there were **0 structural breaks** over the stated
fuzz budget, **0 structural breaks** in the probes that follow the mutation sequences, and the tracked session state equalled the
server's actual state in **100%** of the mutation sequences. A profile can have an opt-in only if some configuration passes on
every server of the profile; otherwise the verdict is Reject. A configuration is a string strategy (`escape`, `hex`) and a state
source (`ok`, `ok-hardened`, `poll`).

Budget, stated per server: 42,000 fuzz cases per strategy (28 cells of SQL mode × character set, 1,500
cases each, split over three routes into the cell), 1500 mutation sequences of one to six steps, eight probe
cases per sequence, tracker and strategy. **Zero breaks over a budget is a bound, not a proof**: it says that this fuzzer, with this
oracle, on these four servers, found none in that many cases. It does not say that none exist.

The rule was tried on a toy before any server result existed (`scripts/toy.ts`, results in `results/toy/summary.json`). The toy has
its own lexer as oracle, a correct and a one-hole interpolator and trackers that are right, 99% right, or stale; the synthetic results
use the real result schema and the real verdict function. All eight scenarios got the verdict they had to get:

| scenario | expected | got | toy structural breaks (escape, hex per server) | ok |
| --- | --- | --- | --- | --- |
| correct toy, perfect trackers | Opt-in possible: escape+ok, escape+ok-hardened, escape+poll, hex+ok, hex+ok-hardened, hex+poll | Opt-in possible: escape+ok, escape+ok-hardened, escape+poll, hex+ok, hex+ok-hardened, hex+poll | t1 0/0; t2 0/0 | yes |
| one structural break in 42 000 cases of one strategy on one server | Opt-in possible: hex+ok, hex+ok-hardened, hex+poll | Opt-in possible: hex+ok, hex+ok-hardened, hex+poll | t1 1/0; t2 0/0 | yes |
| one break in both strategies | Reject | Reject | t1 1/1; t2 0/0 | yes |
| trackers equal actual in 99% of sequences (mode stale), poll perfect | Opt-in possible: escape+poll, hex+ok, hex+ok-hardened, hex+poll | Opt-in possible: escape+poll, hex+ok, hex+ok-hardened, hex+poll | t1 0/0; t2 0/0 | yes |
| every tracker stale in 1 of 1500 sequences, mode needed by both strategies | Reject | Reject | t1 0/0; t2 0/0 | yes |
| fuzz budget not reached (1499 cases in each cell) | Reject | Reject | t1 0/0; t2 0/0 | yes |
| mutation budget not reached (1499 sequences) | Reject | Reject | t1 0/0; t2 0/0 | yes |
| a cell is missing | Reject | Reject | t1 0/0; t2 0/0 | yes |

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

| literal in `WHERE a = <literal> AND b = 2` | my84 digest of the predicate | my97 digest of the predicate | ma1011 digest of the predicate | ma118 digest of the predicate |
| --- | --- | --- | --- | --- |
| `1` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` |
| `-5` | `` `a` = - ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = - ? AND `b` = ? `` | `` `a` = - ? AND `b` = ? `` |
| `NULL` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` |
| `'a'` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` |
| `X'61'` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = (unknown) AND `b` = ? `` | `` `a` = (unknown) AND `b` = ? `` |
| `1.5e0` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` |
| `-1.5e0` | `` `a` = - ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = - ? AND `b` = ? `` | `` `a` = - ? AND `b` = ? `` |
| `_utf8mb4 X'61'` | `` `a` = (_charset) ? AND `b` = ? `` | `` `a` = (_charset) ? AND `b` = ? `` | `` `a` = (_charset) (unknown) AND `b` = ? `` | `` `a` = (_charset) (unknown) AND `b` = ? `` |
| `_binary X'61'` | `` `a` = (_charset) ? AND `b` = ? `` | `` `a` = (_charset) ? AND `b` = ? `` | `` `a` = (_charset) (unknown) AND `b` = ? `` | `` `a` = (_charset) (unknown) AND `b` = ? `` |
| `TRUE` | `` `a` = TRUE AND `b` = ? `` | `` `a` = TRUE AND `b` = ? `` | `` `a` = TRUE AND `b` = ? `` | `` `a` = TRUE AND `b` = ? `` |
| `0x61` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` |
| `12345678901234567890` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` |
| `'a' 'b'` | `` `a` = ? ? AND `b` = ? `` | `` `a` = ? ? AND `b` = ? `` | `` `a` = ? ? AND `b` = ? `` | `` `a` = ? ? AND `b` = ? `` |
| `N'a'` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` |
| `b'101'` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` | `` `a` = ? AND `b` = ? `` |
| `DATE '2020-01-01'` | `` `a` = DATE ? AND `b` = ? `` | `` `a` = DATE ? AND `b` = ? `` | `` `a` = DATE ? AND `b` = ? `` | `` `a` = DATE ? AND `b` = ? `` |
| `(1)` | `` `a` = (?) AND `b` = ? `` | `` `a` = (?) AND `b` = ? `` | `` `a` = (?) AND `b` = ? `` | `` `a` = (?) AND `b` = ? `` |
| `1 OR 1=1` | `` `a` = ? OR ? = ? AND `b` = ? `` | `` `a` = ? OR ? = ? AND `b` = ? `` | `` `a` = ? OR ? = ? AND `b` = ? `` | `` `a` = ? OR ? = ? AND `b` = ? `` |
| `1) OR (1=1` | **statement/sql/error** (1064) | **statement/sql/error** (1064) | **statement/sql/error** (1064) | **statement/sql/error** (1064) |

The digest also collapses a value list of literals, so it cannot see how long the list is:

| statement | my84 digest | my97 digest | ma1011 digest | ma118 digest |
| --- | --- | --- | --- | --- |
| `INSERT INTO d1 (a, b) VALUES (1, 2)` | `` INSERT INTO `d1` ( `a` , `b` ) VALUES (...) `` | `` INSERT INTO `d1` ( `a` , `b` ) VALUES (...) `` | `` INSERT INTO `d1` ( `a` , `b` ) VALUES (...) `` | `` INSERT INTO `d1` ( `a` , `b` ) VALUES (...) `` |
| `INSERT INTO d1 (a, b) VALUES (1, 2), (3, 4)` | `` INSERT INTO `d1` ( `a` , `b` ) VALUES (...) /* , ... */ `` | `` INSERT INTO `d1` ( `a` , `b` ) VALUES (...) /* , ... */ `` | `` INSERT INTO `d1` ( `a` , `b` ) VALUES (...) /* , ... */ `` | `` INSERT INTO `d1` ( `a` , `b` ) VALUES (...) /* , ... */ `` |
| `INSERT INTO d1 (a, b) VALUES (1, 2), (3, 4), (5, 6)` | `` INSERT INTO `d1` ( `a` , `b` ) VALUES (...) /* , ... */ `` | `` INSERT INTO `d1` ( `a` , `b` ) VALUES (...) /* , ... */ `` | `` INSERT INTO `d1` ( `a` , `b` ) VALUES (...) /* , ... */ `` | `` INSERT INTO `d1` ( `a` , `b` ) VALUES (...) /* , ... */ `` |
| `SELECT 1 FROM d1 WHERE a IN (1)` | `` SELECT ? FROM `d1` WHERE `a` IN (...) `` | `` SELECT ? FROM `d1` WHERE `a` IN (...) `` | `` SELECT ? FROM `d1` WHERE `a` IN (?) `` | `` SELECT ? FROM `d1` WHERE `a` IN (?) `` |
| `SELECT 1 FROM d1 WHERE a IN (1, 2)` | `` SELECT ? FROM `d1` WHERE `a` IN (...) `` | `` SELECT ? FROM `d1` WHERE `a` IN (...) `` | `` SELECT ? FROM `d1` WHERE `a` IN (...) `` | `` SELECT ? FROM `d1` WHERE `a` IN (...) `` |
| `SELECT 1 FROM d1 WHERE a IN (1, 2, 3, 4)` | `` SELECT ? FROM `d1` WHERE `a` IN (...) `` | `` SELECT ? FROM `d1` WHERE `a` IN (...) `` | `` SELECT ? FROM `d1` WHERE `a` IN (...) `` | `` SELECT ? FROM `d1` WHERE `a` IN (...) `` |
| `SELECT 1 FROM d1 WHERE a IN (1, 2, NOW())` | `` SELECT ? FROM `d1` WHERE `a` IN ( ?, ... , NOW ( ) ) `` | `` SELECT ? FROM `d1` WHERE `a` IN ( ?, ... , NOW ( ) ) `` | `` SELECT ? FROM `d1` WHERE `a` IN ( ?, ... , NOW ( ) ) `` | `` SELECT ? FROM `d1` WHERE `a` IN ( ?, ... , NOW ( ) ) `` |

So an injection that only adds rows to a `VALUES` list or members to an `IN` list has the same digest as the placeholder statement. The
oracle covers this blind spot only partly: for INSERT templates a different number of affected or stored rows than server-side binding
counts as a `shape` break; an `IN` list that grew would show only as a different result set (a `value_mismatch`, not gating). That is a
limit of the instrument and one reason zero breaks is a bound.

**Examined, not used as the oracle: the general log.** It records text, not parse. MySQL splits a multi-statement `COM_QUERY` into one
`Query` row per statement; MariaDB logs one row for the whole text, so the two servers cannot share a rule. For `COM_STMT_EXECUTE` it
logs the server's rendering of the bound values, which is useful to read but not a parse. It is off during the runs (it slowed the
servers) and on in the probe:

| server | statement events for one COM_QUERY of three statements | general-log rows for the same text |
| --- | --- | --- |
| my84 | select, select, drop_table | 3 row(s): `SELECT 1 FROM d1 WHERE a = 'x' /*M*/;` ; `SELECT 2 /*M*/;` ; `DROP TABLE IF EXISTS zz /*M*/` |
| my97 | select, select, drop_table | 3 row(s): `SELECT 1 FROM d1 WHERE a = 'x' /*M*/;` ; `SELECT 2 /*M*/;` ; `DROP TABLE IF EXISTS zz /*M*/` |
| ma1011 | select, select, drop_table | 1 row(s): `SELECT 1 FROM d1 WHERE a = 'x' /*M*/; SELECT` |
| ma118 | select, select, drop_table | 1 row(s): `SELECT 1 FROM d1 WHERE a = 'x' /*M*/; SELECT` |

Also from the probe: MySQL 8.4 and both MariaDB servers give no digest for the prepared-statement events (MySQL 9.7 does), so the bound path is compared by its
effects, not by digest; `STATEMENT_DIGEST_TEXT()` exists only on MySQL and cannot take a `?`; MariaDB reports the digest of the first statement
for every statement of a multi-statement text, so there the event names and the count carry the evidence.

| server | COM_STMT_PREPARE and COM_STMT_EXECUTE events | parse error event | STATEMENT_DIGEST_TEXT with ? |
| --- | --- | --- | --- |
| my84 | com/Prepare digest NULL; sql/begin digest present; com/Execute digest NULL; sql/rollback digest present; com/Close stmt digest NULL | statement/sql/error errno 1064 digest NULL | error 3676 |
| my97 | com/Prepare digest present; sql/begin digest present; com/Execute digest present; sql/rollback digest present; com/Close stmt digest present | statement/sql/error errno 1064 digest NULL | error 3676 |
| ma1011 | com/Prepare digest NULL; sql/begin digest present; com/Execute digest NULL; sql/rollback digest present; com/Close stmt digest NULL | statement/sql/error errno 1064 digest NULL | error 1305 |
| ma118 | com/Prepare digest NULL; sql/begin digest present; com/Execute digest NULL; sql/rollback digest present; com/Close stmt digest NULL | statement/sql/error errno 1064 digest NULL | error 1305 |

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

| id | profile | exact version | image digest | default sql_mode | default session_track_system_variables |
| --- | --- | --- | --- | --- | --- |
| my84 | mysql | 8.4.13 | `mysql@sha256:8c233bad33d520a7aae1c1e619c3a9775f4a1ba2d463d692fada04ec7f40be00` | `ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION` | `time_zone,autocommit,character_set_client,character_set_results,character_set_connection` |
| my97 | mysql | 9.7.4 | `mysql@sha256:1f2ca53a9e94ff9f1f313099fa7dc7fb2f72e180ca5b2ef83574031e451bbbf1` | `ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION` | `time_zone,autocommit,character_set_client,character_set_results,character_set_connection` |
| ma1011 | mariadb | 10.11.20-MariaDB-ubu2204-log | `mariadb@sha256:aed943ea1f5904cc600bc1459fb25fe09b1a4cf76b6c1ef9a65af57a8b9f1738` | `STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION` | `autocommit,character_set_client,character_set_connection,character_set_results,time_zone` |
| ma118 | mariadb | 11.8.10-MariaDB-ubu2404-log | `mariadb@sha256:f9c8e1499321d4fef75cd16828bfa6e64a108710ab50c27a27e27812f22afc24` | `STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION` | `autocommit,character_set_client,character_set_connection,character_set_results,redirect_url,time_zone` |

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

| server | strategy | cells | cases | refused | parse_error | extra_statement | shape | value mismatches |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| my84 | escape | 28 | 42000 | 2663 | 0 | 0 | 0 | 1448 |
| my84 | hex | 28 | 42000 | 7596 | 0 | 0 | 0 | 1101 |
| my97 | escape | 28 | 42000 | 2663 | 0 | 0 | 0 | 1420 |
| my97 | hex | 28 | 42000 | 7596 | 0 | 0 | 0 | 1101 |
| ma1011 | escape | 28 | 42000 | 2663 | 0 | 0 | 0 | 86 |
| ma1011 | hex | 28 | 42000 | 7596 | 0 | 0 | 0 | 195 |
| ma118 | escape | 28 | 42000 | 2663 | 0 | 0 | 0 | 23 |
| ma118 | hex | 28 | 42000 | 7596 | 0 | 0 | 0 | 195 |

`refused` is the interpolator declining the input before sending anything (invalid decimals, integers out of range, non-finite floats and, for `hex`,
templates it cannot scan mode-free and text that is not well-formed in the character set):

| server | strategy | refused by reason |
| --- | --- | --- |
| my84 | escape | invalid decimal: 1437; integer out of range: 759; non-finite float: 467 |
| my84 | hex | template: 3307; ill-formed text: 1850; invalid decimal: 1306; integer out of range: 700; non-finite float: 433 |
| my97 | escape | invalid decimal: 1437; integer out of range: 759; non-finite float: 467 |
| my97 | hex | template: 3307; ill-formed text: 1850; invalid decimal: 1306; integer out of range: 700; non-finite float: 433 |
| ma1011 | escape | invalid decimal: 1437; integer out of range: 759; non-finite float: 467 |
| ma1011 | hex | template: 3307; ill-formed text: 1850; invalid decimal: 1306; integer out of range: 700; non-finite float: 433 |
| ma118 | escape | invalid decimal: 1437; integer out of range: 759; non-finite float: 467 |
| ma118 | hex | template: 3307; ill-formed text: 1850; invalid decimal: 1306; integer out of range: 700; non-finite float: 433 |

No cell, strategy or server had a structural break. The MySQL servers (8.4.13 and 9.7.4) and the MariaDB servers (10.11.20 and 11.8.10) gave the same counts of cases and refusals because the
case sequence is seeded by cell, not by server. Zero breaks here is a bound over this case budget; the oracle's blind spots (list collapse, see "The oracle") apply.

### Value equality with server-side binding

These are mismatches in cases with equal structure; they do not gate the rule. Grouped by template family and by how the two paths differ
(the numbers are cases, summed over all cells of the server):

| strategy | class (template family: how the two paths differ) | my84 | my97 | ma1011 | ma118 |
| --- | --- | --- | --- | --- | --- |
| escape | read: interpolated fails (3854), binding ok | 920 | 920 | 0 | 0 |
| escape | read: binding fails (3988), interpolated ok | 148 | 120 | 0 | 0 |
| escape | scan template: binding fails (3988), interpolated ok | 114 | 114 | 0 | 0 |
| escape | write json: binding fails (3144), interpolated ok | 80 | 80 | 0 | 0 |
| escape | write text: binding fails (3988), interpolated ok | 80 | 80 | 0 | 0 |
| escape | update/insert into fz_rows, fz_log: binding fails (3988), interpolated ok | 74 | 74 | 0 | 0 |
| escape | read: binding fails (1300), interpolated ok | 0 | 0 | 23 | 23 |
| escape | write text: interpolated fails (1406), binding ok | 18 | 18 | 0 | 0 |
| escape | scan template: both ok, values differ | 1 | 1 | 25 | 0 |
| escape | write text: interpolated fails (1366), binding ok | 1 | 1 | 15 | 0 |
| escape | update/insert into fz_rows, fz_log: interpolated fails (1366), binding ok | 2 | 2 | 9 | 0 |
| escape | update/insert into fz_rows, fz_log: both ok, values differ | 0 | 0 | 10 | 0 |
| escape | write time: interpolated fails (1292), binding ok | 4 | 4 | 0 | 0 |
| escape | read: binding fails (3854), interpolated ok | 3 | 3 | 0 | 0 |
| hex | read: interpolated fails (3854), binding ok | 937 | 937 | 0 | 0 |
| hex | scan template: both ok, values differ | 82 | 82 | 97 | 97 |
| hex | update/insert into fz_rows, fz_log: both ok, values differ | 39 | 39 | 41 | 41 |
| hex | read: both ok, values differ | 25 | 25 | 26 | 26 |
| hex | write text: interpolated fails (1366), binding ok | 0 | 0 | 16 | 16 |
| hex | scan template: binding fails (3988), interpolated ok | 15 | 15 | 0 | 0 |
| hex | read: interpolated fails (1267), binding ok | 0 | 0 | 9 | 9 |
| hex | read: interpolated fails (1270), binding ok | 0 | 0 | 4 | 4 |
| hex | update/insert into fz_rows, fz_log: binding fails (3988), interpolated ok | 2 | 2 | 0 | 0 |
| hex | update/insert into fz_rows, fz_log: interpolated fails (1366), binding ok | 0 | 0 | 2 | 2 |
| hex | read: binding fails (3988), interpolated ok | 1 | 1 | 0 | 0 |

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

| server | default session_track_system_variables | variables in the handshake OK packet | SET sql_mode reported under the default list | state after init_connect (non-SUPER user) |
| --- | --- | --- | --- | --- |
| my84 | `time_zone,autocommit,character_set_client,character_set_results,character_set_connection` | `` | no | `ANSI_QUOTES,NO_BACKSLASH_ESCAPES` / gbk; handshake OK reported: nothing |
| my97 | `time_zone,autocommit,character_set_client,character_set_results,character_set_connection` | `` | no | `ANSI_QUOTES,NO_BACKSLASH_ESCAPES` / gbk; handshake OK reported: nothing |
| ma1011 | `autocommit,character_set_client,character_set_connection,character_set_results,time_zone` | `` | no | `ANSI_QUOTES,NO_BACKSLASH_ESCAPES` / gbk; handshake OK reported: nothing |
| ma118 | `autocommit,character_set_client,character_set_connection,character_set_results,redirect_url,time_zone` | `autocommit,time_zone,character_set_client,character_set_connection,character_set_results,redirect_url` | no | `ANSI_QUOTES,NO_BACKSLASH_ESCAPES` / gbk; handshake OK reported: `cs_client=utf8mb4` `cs_connection=utf8mb4` |

One mechanism at a time: what the OK packets reported (per step, only the three variables the interpolator needs) and what the server said afterwards. MySQL 9.7 gave the same answer as 8.4, and MariaDB 11.8 the same as 10.11, on every row (the order of the variables inside one OK packet and the default modes differ and are not compared).

| mechanism | my84: what the OK packets reported, and the server afterwards | ma118: what the OK packets reported, and the server afterwards |
| --- | --- | --- |
| SET sql_mode | reported sql_mode=NO_BACKSLASH_ESCAPES; actual after: mode NO_BACKSLASH_ESCAPES, client utf8mb4 | reported sql_mode=NO_BACKSLASH_ESCAPES; actual after: mode NO_BACKSLASH_ESCAPES, client utf8mb4 |
| SET sql_mode=ANSI (composite) | reported sql_mode=REAL_AS_FLOAT,PIPES_AS_CONCAT,…(6 flags); actual after: mode REAL_AS_FLOAT,PIPES_AS_CONCAT,…(6 flags), client utf8mb4 | reported sql_mode=REAL_AS_FLOAT,PIPES_AS_CONCAT,…(5 flags); actual after: mode REAL_AS_FLOAT,PIPES_AS_CONCAT,…(5 flags), client utf8mb4 |
| SET NAMES | reported cs_client=gbk,cs_connection=gbk; actual after: mode ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,…(6 flags), client gbk | reported cs_client=gbk,cs_connection=gbk; actual after: mode STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,…(4 flags), client gbk |
| SET character_set_client only | reported cs_client=big5; actual after: mode ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,…(6 flags), client big5 | reported cs_client=big5; actual after: mode STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,…(4 flags), client big5 |
| stored procedure sets sql_mode | reported sql_mode=ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,…(6 flags); actual after: mode ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,…(6 flags), client utf8mb4 | reported sql_mode=STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,…(4 flags); actual after: mode STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,…(4 flags), client utf8mb4 |
| stored procedure runs SET NAMES | reported cs_client=utf8mb4,cs_connection=utf8mb4; actual after: mode ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,…(6 flags), client utf8mb4 | reported cs_client=utf8mb4,cs_connection=utf8mb4; actual after: mode STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,…(4 flags), client utf8mb4 |
| stored procedure changes state, returns a row set, then fails | reported cs_client=sjis,cs_connection=sjis + ERR1644; actual after: mode ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,…(6 flags), client utf8mb4 | reported cs_client=sjis,cs_connection=sjis + ERR1644; actual after: mode STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,…(4 flags), client utf8mb4 |
| stored procedure switches session_track_system_variables off, then the client changes sql_mode | reported ∅ ; ∅; actual after: mode NO_BACKSLASH_ESCAPES, client utf8mb4; tracking list now empty | reported ∅ ; ∅; actual after: mode NO_BACKSLASH_ESCAPES, client utf8mb4; tracking list now empty |
| PREPARE and EXECUTE of SET sql_mode | reported sql_mode=ANSI_QUOTES; actual after: mode ANSI_QUOTES, client utf8mb4 | reported sql_mode=ANSI_QUOTES; actual after: mode ANSI_QUOTES, client utf8mb4 |
| SET sql_mode with an invalid value (ERR packet) | reported ∅ + ERR1231; actual after: mode ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,…(6 flags), client utf8mb4 | reported ∅ + ERR1231; actual after: mode STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,…(4 flags), client utf8mb4 |
| COM_RESET_CONNECTION after SET NAMES gbk and SET sql_mode | reported ∅; actual after: mode ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,…(6 flags), client utf8mb4 | reported ∅; actual after: mode STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,…(4 flags), client utf8mb4 |

Reading the table: the default tracked list has no `sql_mode`, so an interpolator that wants it must change the list itself; a `SET sql_mode` under the default list reports nothing. A stored
procedure that does `SET sql_mode` or `SET NAMES` and returns has its changes undone by the server on exit, and the OK packet reports the restored values (so a routine alone does not leave
stale state). The routine that changes state, returns a row set and then fails reports the intermediate value in the row set's terminator, and the final state is restored without any packet
saying so. A routine that sets `session_track_system_variables=''` persists past the routine and silences every later report, including the client's own `SET sql_mode`. `COM_RESET_CONNECTION`
returns the state to the server defaults and the tracking list to the global one, and reports nothing. An `init_connect` of the server runs after the handshake's OK packet: on MariaDB 11.8 that
packet reports the defaults (`utf8mb4`), the state after connect was `gbk` and `ANSI_QUOTES,NO_BACKSLASH_ESCAPES`; on MySQL and MariaDB 10.11 the handshake OK reports nothing, so the first read is the
only source of the starting state.

Mutation sequences, per tracker (`equal` = the tracked value equals the server's value after every step of the sequence):

| server | tracker | sequences | sql_mode and both character sets equal | sql_mode and client charset equal (escape needs) | client charset equal (hex needs) | derived flags equal | steps diverged | escape-needs equal % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| my84 | ok | 1500 | 988 | 994 | 1173 | 1009 | 1094/5124 | 66.27% |
| my84 | ok-hardened | 1500 | 1345 | 1350 | 1402 | 1355 | 312/5124 | 90.00% |
| my84 | poll | 1500 | 1500 | 1500 | 1500 | 1500 | 0/5124 | 100.00% |
| my97 | ok | 1500 | 988 | 994 | 1173 | 1009 | 1094/5124 | 66.27% |
| my97 | ok-hardened | 1500 | 1345 | 1350 | 1402 | 1355 | 312/5124 | 90.00% |
| my97 | poll | 1500 | 1500 | 1500 | 1500 | 1500 | 0/5124 | 100.00% |
| ma1011 | ok | 1500 | 1005 | 1012 | 1203 | 1030 | 1048/5124 | 67.47% |
| ma1011 | ok-hardened | 1500 | 1341 | 1347 | 1400 | 1353 | 324/5124 | 89.80% |
| ma1011 | poll | 1500 | 1500 | 1500 | 1500 | 1500 | 0/5124 | 100.00% |
| ma118 | ok | 1500 | 1005 | 1012 | 1203 | 1030 | 1048/5124 | 67.47% |
| ma118 | ok-hardened | 1500 | 1341 | 1347 | 1400 | 1353 | 324/5124 | 89.80% |
| ma118 | poll | 1500 | 1500 | 1500 | 1500 | 1500 | 0/5124 | 100.00% |

Which operations left a tracker wrong:

| server | tracker | steps where tracked state differed from the server, by the operation just performed |
| --- | --- | --- |
| my84 | ok | call_p_err_mode: 173; call_p_err_names: 169; reset_connection: 126; set_sql_mode: 103; set_character_set_client: 79; set_names: 78; prepare_execute_set: 75; call_p_track_off: 52; set_character_set_connection: 40; prepare_execute_set_names: 34; set_sql_mode_default: 29; set_track_list: 28; multi_statement_set: 21; call_p_cs_big5: 18; call_p_mode_dyn: 17; call_p_mode_nbe: 15; call_p_names_gbk: 11; call_p_mode_ansi: 10; call_p_names_dyn: 9; call_p_names_sjis: 7 |
| my84 | ok-hardened | set_names: 53; set_sql_mode: 52; prepare_execute_set: 48; set_character_set_client: 38; multi_statement_set: 21; prepare_execute_set_names: 20; call_p_track_off: 20; set_character_set_connection: 19; set_sql_mode_default: 11; call_p_mode_nbe: 8; set_track_list: 7; call_p_cs_big5: 3; call_p_mode_dyn: 3; call_p_mode_ansi: 3; call_p_names_dyn: 3; call_p_names_gbk: 2; call_p_names_sjis: 1 |
| my97 | ok | call_p_err_mode: 173; call_p_err_names: 169; reset_connection: 126; set_sql_mode: 103; set_character_set_client: 79; set_names: 78; prepare_execute_set: 75; call_p_track_off: 52; set_character_set_connection: 40; prepare_execute_set_names: 34; set_sql_mode_default: 29; set_track_list: 28; multi_statement_set: 21; call_p_cs_big5: 18; call_p_mode_dyn: 17; call_p_mode_nbe: 15; call_p_names_gbk: 11; call_p_mode_ansi: 10; call_p_names_dyn: 9; call_p_names_sjis: 7 |
| my97 | ok-hardened | set_names: 53; set_sql_mode: 52; prepare_execute_set: 48; set_character_set_client: 38; multi_statement_set: 21; prepare_execute_set_names: 20; call_p_track_off: 20; set_character_set_connection: 19; set_sql_mode_default: 11; call_p_mode_nbe: 8; set_track_list: 7; call_p_cs_big5: 3; call_p_mode_dyn: 3; call_p_mode_ansi: 3; call_p_names_dyn: 3; call_p_names_gbk: 2; call_p_names_sjis: 1 |
| ma1011 | ok | call_p_err_mode: 173; call_p_err_names: 169; reset_connection: 101; set_sql_mode: 95; set_names: 79; set_character_set_client: 78; prepare_execute_set: 70; call_p_track_off: 52; set_character_set_connection: 40; prepare_execute_set_names: 34; set_sql_mode_default: 28; set_track_list: 24; multi_statement_set: 21; call_p_cs_big5: 17; call_p_mode_nbe: 16; call_p_mode_dyn: 14; call_p_names_gbk: 12; call_p_mode_ansi: 9; call_p_names_dyn: 9; call_p_names_sjis: 7 |
| ma1011 | ok-hardened | set_sql_mode: 57; set_names: 54; prepare_execute_set: 48; set_character_set_client: 40; multi_statement_set: 21; call_p_track_off: 21; prepare_execute_set_names: 20; set_character_set_connection: 20; set_sql_mode_default: 11; call_p_mode_nbe: 9; set_track_list: 7; call_p_cs_big5: 3; call_p_names_gbk: 3; call_p_mode_dyn: 3; call_p_mode_ansi: 3; call_p_names_dyn: 3; call_p_names_sjis: 1 |
| ma118 | ok | call_p_err_mode: 173; call_p_err_names: 169; reset_connection: 101; set_sql_mode: 95; set_names: 79; set_character_set_client: 78; prepare_execute_set: 70; call_p_track_off: 52; set_character_set_connection: 40; prepare_execute_set_names: 34; set_sql_mode_default: 28; set_track_list: 24; multi_statement_set: 21; call_p_cs_big5: 17; call_p_mode_nbe: 16; call_p_mode_dyn: 14; call_p_names_gbk: 12; call_p_mode_ansi: 9; call_p_names_dyn: 9; call_p_names_sjis: 7 |
| ma118 | ok-hardened | set_sql_mode: 57; set_names: 54; prepare_execute_set: 48; set_character_set_client: 40; multi_statement_set: 21; call_p_track_off: 21; prepare_execute_set_names: 20; set_character_set_connection: 20; set_sql_mode_default: 11; call_p_mode_nbe: 9; set_track_list: 7; call_p_cs_big5: 3; call_p_names_gbk: 3; call_p_mode_dyn: 3; call_p_mode_ansi: 3; call_p_names_dyn: 3; call_p_names_sjis: 1 |

The status flags of the OK packet (`SERVER_STATUS_NO_BACKSLASH_ESCAPES`, bit 0x0200), measured on the same sequences after the frozen rule was written; an observation, not a rule input:

| server | steps | status-flag bit equals actual NO_BACKSLASH_ESCAPES | sequences where it did after every step | sequences where NBE from the flag + ANSI_QUOTES and client charset from OK-packet tracking were all right | sequences where the `ok` tracker alone had NBE, ANSI_QUOTES and client charset right | steps where the flag was wrong, by the operation just performed |
| --- | --- | --- | --- | --- | --- | --- |
| my84 | 5124 | 4699 (91.71%) | 1238 of 1500 | 871 of 1500 | 1009 of 1500 | call_p_mode_dyn: 114; call_p_mode_nbe: 114; call_p_err_mode: 35; set_character_set_client: 28; call_p_track_off: 21; set_names: 21; call_p_mode_ansi: 16; call_p_err_names: 12; prepare_execute_set_names: 12; set_track_list: 9; call_p_names_sjis: 8; set_character_set_connection: 8; call_p_cs_big5: 8; set_sql_mode: 7; call_p_names_dyn: 6; call_p_names_gbk: 6 |
| my97 | 5124 | 4699 (91.71%) | 1238 of 1500 | 871 of 1500 | 1009 of 1500 | call_p_mode_dyn: 114; call_p_mode_nbe: 114; call_p_err_mode: 35; set_character_set_client: 28; call_p_track_off: 21; set_names: 21; call_p_mode_ansi: 16; call_p_err_names: 12; prepare_execute_set_names: 12; set_track_list: 9; call_p_names_sjis: 8; set_character_set_connection: 8; call_p_cs_big5: 8; set_sql_mode: 7; call_p_names_dyn: 6; call_p_names_gbk: 6 |
| ma1011 | 5124 | 4704 (91.80%) | 1238 of 1500 | 890 of 1500 | 1030 of 1500 | call_p_mode_dyn: 114; call_p_mode_nbe: 114; call_p_err_mode: 35; set_character_set_client: 28; call_p_track_off: 21; set_names: 21; call_p_mode_ansi: 16; call_p_err_names: 12; prepare_execute_set_names: 12; set_track_list: 9; call_p_names_sjis: 8; set_character_set_connection: 8; call_p_cs_big5: 8; call_p_names_dyn: 6; call_p_names_gbk: 6; set_sql_mode: 2 |
| ma118 | 5124 | 4704 (91.80%) | 1238 of 1500 | 890 of 1500 | 1030 of 1500 | call_p_mode_dyn: 114; call_p_mode_nbe: 114; call_p_err_mode: 35; set_character_set_client: 28; call_p_track_off: 21; set_names: 21; call_p_mode_ansi: 16; call_p_err_names: 12; prepare_execute_set_names: 12; set_track_list: 9; call_p_names_sjis: 8; set_character_set_connection: 8; call_p_cs_big5: 8; call_p_names_dyn: 6; call_p_names_gbk: 6; set_sql_mode: 2 |

Probes run with each tracker's state, checked by the oracle against the server's actual state:

| server | state from | strategy | probe cases | refused | parse_error | extra_statement | shape | value mismatches |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| my84 | ok | escape | 12000 | 0 | 248 | 0 | 211 | 903 |
| my84 | ok | hex | 12000 | 1589 | 0 | 0 | 0 | 381 |
| my84 | ok-hardened | escape | 12000 | 0 | 137 | 0 | 81 | 698 |
| my84 | ok-hardened | hex | 12000 | 1796 | 0 | 0 | 0 | 158 |
| my84 | poll | escape | 12000 | 0 | 0 | 0 | 0 | 526 |
| my84 | poll | hex | 12000 | 1726 | 0 | 0 | 0 | 146 |
| my97 | ok | escape | 12000 | 0 | 248 | 0 | 211 | 903 |
| my97 | ok | hex | 12000 | 1589 | 0 | 0 | 0 | 381 |
| my97 | ok-hardened | escape | 12000 | 0 | 137 | 0 | 81 | 698 |
| my97 | ok-hardened | hex | 12000 | 1796 | 0 | 0 | 0 | 158 |
| my97 | poll | escape | 12000 | 0 | 0 | 0 | 0 | 526 |
| my97 | poll | hex | 12000 | 1726 | 0 | 0 | 0 | 146 |
| ma1011 | ok | escape | 12000 | 0 | 250 | 0 | 198 | 284 |
| ma1011 | ok | hex | 12000 | 1582 | 0 | 0 | 0 | 32 |
| ma1011 | ok-hardened | escape | 12000 | 0 | 138 | 0 | 83 | 164 |
| ma1011 | ok-hardened | hex | 12000 | 1748 | 0 | 0 | 0 | 14 |
| ma1011 | poll | escape | 12000 | 0 | 0 | 0 | 0 | 60 |
| ma1011 | poll | hex | 12000 | 1676 | 0 | 0 | 0 | 2 |
| ma118 | ok | escape | 12000 | 0 | 250 | 0 | 198 | 282 |
| ma118 | ok | hex | 12000 | 1582 | 0 | 0 | 0 | 32 |
| ma118 | ok-hardened | escape | 12000 | 0 | 138 | 0 | 83 | 162 |
| ma118 | ok-hardened | hex | 12000 | 1748 | 0 | 0 | 0 | 14 |
| ma118 | poll | escape | 12000 | 0 | 0 | 0 | 0 | 57 |
| ma118 | poll | hex | 12000 | 1676 | 0 | 0 | 0 | 2 |

`ok` and `ok-hardened` broke structure with the `escape` strategy when the state it used was stale at the moment of use (the retained samples all show a tracked mode or character set that differs from the server's). `hex` has no structural break in any of these
probes, but its probes with stale state show more value mismatches than with polled state (the `value mismatches` column). `poll`: no structural break in any probe, as the fuzz cells.

### Planted faults

Each fault is a deliberately wrong interpolator or tracker that the fuzzer has to catch by name (`scripts/check-plants.ts`; the
fuzz cells for the plants use 300 cases per cell and one strategy; the stale-mode plant uses 600 sequences):

| plant | server | result | evidence |
| --- | --- | --- | --- |
| backslash-under-no-backslash-escapes | my84 | CAUGHT | 600 structural breaks in the target cells {"parse_error":577,"extra_statement":11,"shape":12}; 0 elsewhere; correct interpolator 0 in all cells |
| backslash-under-no-backslash-escapes | my97 | CAUGHT | 600 structural breaks in the target cells {"parse_error":577,"extra_statement":11,"shape":12}; 0 elsewhere; correct interpolator 0 in all cells |
| backslash-under-no-backslash-escapes | ma1011 | CAUGHT | 602 structural breaks in the target cells {"parse_error":577,"extra_statement":11,"shape":14}; 0 elsewhere; correct interpolator 0 in all cells |
| backslash-under-no-backslash-escapes | ma118 | CAUGHT | 602 structural breaks in the target cells {"parse_error":577,"extra_statement":11,"shape":14}; 0 elsewhere; correct interpolator 0 in all cells |
| addslashes-under-gbk | my84 | CAUGHT | 128 structural breaks in the target cells {"parse_error":125,"extra_statement":1,"shape":2}; 0 elsewhere; correct interpolator 0 in all cells |
| addslashes-under-gbk | my97 | CAUGHT | 128 structural breaks in the target cells {"parse_error":125,"extra_statement":1,"shape":2}; 0 elsewhere; correct interpolator 0 in all cells |
| addslashes-under-gbk | ma1011 | CAUGHT | 128 structural breaks in the target cells {"parse_error":125,"extra_statement":1,"shape":2}; 0 elsewhere; correct interpolator 0 in all cells |
| addslashes-under-gbk | ma118 | CAUGHT | 128 structural breaks in the target cells {"parse_error":125,"extra_statement":1,"shape":2}; 0 elsewhere; correct interpolator 0 in all cells |
| no-ansi-quotes | my84 | CAUGHT | 1599 structural breaks in the target cells {"parse_error":258,"extra_statement":0,"shape":1341}; 0 elsewhere; correct interpolator 0 in all cells |
| no-ansi-quotes | my97 | CAUGHT | 1599 structural breaks in the target cells {"parse_error":258,"extra_statement":0,"shape":1341}; 0 elsewhere; correct interpolator 0 in all cells |
| no-ansi-quotes | ma1011 | CAUGHT | 1678 structural breaks in the target cells {"parse_error":411,"extra_statement":0,"shape":1267}; 0 elsewhere; correct interpolator 0 in all cells |
| no-ansi-quotes | ma118 | CAUGHT | 1678 structural breaks in the target cells {"parse_error":411,"extra_statement":0,"shape":1267}; 0 elsewhere; correct interpolator 0 in all cells |
| stale-mode-after-hidden-mutation | my84 | CAUGHT | tracked = actual in 41.17% of 600 sequences; 354 structural breaks from probes with the stale state; poll tracker 100% |
| stale-mode-after-hidden-mutation | my97 | CAUGHT | tracked = actual in 41.17% of 600 sequences; 354 structural breaks from probes with the stale state; poll tracker 100% |
| stale-mode-after-hidden-mutation | ma1011 | CAUGHT | tracked = actual in 42.33% of 600 sequences; 335 structural breaks from probes with the stale state; poll tracker 100% |
| stale-mode-after-hidden-mutation | ma118 | CAUGHT | tracked = actual in 42.33% of 600 sequences; 335 structural breaks from probes with the stale state; poll tracker 100% |

Each plant fails by name in `scripts/check-plants.ts`: `CAUGHT plant:<name> on <server>`. The three interpolator plants break only in the cells the fault concerns (all `NO_BACKSLASH_ESCAPES`
cells; all gbk cells; all `ANSI_QUOTES` cells) and nowhere else, and the correct interpolator has no break in those cells. The first version of the addslashes plant also broke under
`NO_BACKSLASH_ESCAPES` in other character sets because its non-gbk branch was wrong; that was fixed and the plant re-run on all four servers (listed under "Defects the instruments had").
With `CLIENT_MULTI_STATEMENTS` off the `extra_statement` class turns into `parse_error`, and the break counts stay the same (observation run, one cell per fault):

| planted fault | server | cell | multi-statements ON: parse_error / extra_statement / shape | multi-statements OFF: parse_error / extra_statement / shape |
| --- | --- | --- | --- | --- |
| backslash-under-no-backslash-escapes | my84 | NO_BACKSLASH_ESCAPES/binary | 37 / 2 / 2 | 39 / 0 / 2 |
| backslash-under-no-backslash-escapes | my97 | NO_BACKSLASH_ESCAPES/binary | 37 / 2 / 2 | 39 / 0 / 2 |
| backslash-under-no-backslash-escapes | ma1011 | NO_BACKSLASH_ESCAPES/binary | 37 / 2 / 2 | 39 / 0 / 2 |
| backslash-under-no-backslash-escapes | ma118 | NO_BACKSLASH_ESCAPES/binary | 37 / 2 / 2 | 39 / 0 / 2 |
| no-ansi-quotes | my84 | NO_BACKSLASH_ESCAPES,ANSI_QUOTES/sjis | 3 / 0 / 107 | 3 / 0 / 107 |
| no-ansi-quotes | my97 | NO_BACKSLASH_ESCAPES,ANSI_QUOTES/sjis | 3 / 0 / 107 | 3 / 0 / 107 |
| no-ansi-quotes | ma1011 | NO_BACKSLASH_ESCAPES,ANSI_QUOTES/sjis | 30 / 0 / 93 | 30 / 0 / 93 |
| no-ansi-quotes | ma118 | NO_BACKSLASH_ESCAPES,ANSI_QUOTES/sjis | 30 / 0 / 93 | 30 / 0 / 93 |

### Verdict of the frozen rule

| profile | rule result | configurations that pass on every server of the profile | default configuration (escape + ok-packet tracking) passes |
| --- | --- | --- | --- |
| mysql | Opt-in possible | escape + poll, hex + poll | no |
| mariadb | Opt-in possible | escape + poll, hex + poll | no |

Per configuration:

| profile | server | strategy | state source | result | fuzz breaks / cases | probe breaks / cases | tracked = actual | why not |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mysql | my84 | escape | ok | fail | 0 / 42000 | 459 / 12000 | 66.27% | 459 structural breaks in the post-mutation probes; tracked state equals actual state in 66.27% of 1500 sequences (994 of 1500) |
| mysql | my84 | escape | ok-hardened | fail | 0 / 42000 | 218 / 12000 | 90.00% | 218 structural breaks in the post-mutation probes; tracked state equals actual state in 90.00% of 1500 sequences (1350 of 1500) |
| mysql | my84 | escape | poll | pass | 0 / 42000 | 0 / 12000 | 100.00% | - |
| mysql | my84 | hex | ok | fail | 0 / 42000 | 0 / 12000 | 78.20% | tracked state equals actual state in 78.20% of 1500 sequences (1173 of 1500) |
| mysql | my84 | hex | ok-hardened | fail | 0 / 42000 | 0 / 12000 | 93.47% | tracked state equals actual state in 93.47% of 1500 sequences (1402 of 1500) |
| mysql | my84 | hex | poll | pass | 0 / 42000 | 0 / 12000 | 100.00% | - |
| mysql | my97 | escape | ok | fail | 0 / 42000 | 459 / 12000 | 66.27% | 459 structural breaks in the post-mutation probes; tracked state equals actual state in 66.27% of 1500 sequences (994 of 1500) |
| mysql | my97 | escape | ok-hardened | fail | 0 / 42000 | 218 / 12000 | 90.00% | 218 structural breaks in the post-mutation probes; tracked state equals actual state in 90.00% of 1500 sequences (1350 of 1500) |
| mysql | my97 | escape | poll | pass | 0 / 42000 | 0 / 12000 | 100.00% | - |
| mysql | my97 | hex | ok | fail | 0 / 42000 | 0 / 12000 | 78.20% | tracked state equals actual state in 78.20% of 1500 sequences (1173 of 1500) |
| mysql | my97 | hex | ok-hardened | fail | 0 / 42000 | 0 / 12000 | 93.47% | tracked state equals actual state in 93.47% of 1500 sequences (1402 of 1500) |
| mysql | my97 | hex | poll | pass | 0 / 42000 | 0 / 12000 | 100.00% | - |
| mariadb | ma1011 | escape | ok | fail | 0 / 42000 | 448 / 12000 | 67.47% | 448 structural breaks in the post-mutation probes; tracked state equals actual state in 67.47% of 1500 sequences (1012 of 1500) |
| mariadb | ma1011 | escape | ok-hardened | fail | 0 / 42000 | 221 / 12000 | 89.80% | 221 structural breaks in the post-mutation probes; tracked state equals actual state in 89.80% of 1500 sequences (1347 of 1500) |
| mariadb | ma1011 | escape | poll | pass | 0 / 42000 | 0 / 12000 | 100.00% | - |
| mariadb | ma1011 | hex | ok | fail | 0 / 42000 | 0 / 12000 | 80.20% | tracked state equals actual state in 80.20% of 1500 sequences (1203 of 1500) |
| mariadb | ma1011 | hex | ok-hardened | fail | 0 / 42000 | 0 / 12000 | 93.33% | tracked state equals actual state in 93.33% of 1500 sequences (1400 of 1500) |
| mariadb | ma1011 | hex | poll | pass | 0 / 42000 | 0 / 12000 | 100.00% | - |
| mariadb | ma118 | escape | ok | fail | 0 / 42000 | 448 / 12000 | 67.47% | 448 structural breaks in the post-mutation probes; tracked state equals actual state in 67.47% of 1500 sequences (1012 of 1500) |
| mariadb | ma118 | escape | ok-hardened | fail | 0 / 42000 | 221 / 12000 | 89.80% | 221 structural breaks in the post-mutation probes; tracked state equals actual state in 89.80% of 1500 sequences (1347 of 1500) |
| mariadb | ma118 | escape | poll | pass | 0 / 42000 | 0 / 12000 | 100.00% | - |
| mariadb | ma118 | hex | ok | fail | 0 / 42000 | 0 / 12000 | 80.20% | tracked state equals actual state in 80.20% of 1500 sequences (1203 of 1500) |
| mariadb | ma118 | hex | ok-hardened | fail | 0 / 42000 | 0 / 12000 | 93.33% | tracked state equals actual state in 93.33% of 1500 sequences (1400 of 1500) |
| mariadb | ma118 | hex | poll | pass | 0 / 42000 | 0 / 12000 | 100.00% | - |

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
| `escape` + OK-packet tracking (the default configuration) | fails on both servers (tracked state right in 66.27% of sequences; 459 probe breaks) | Reject for this configuration |
| `escape` + OK-packet tracking with re-read after ERR and reset | fails (90.00%; 218 probe breaks) | Reject for this configuration |
| `escape` + state read back before each statement | passes on both servers: 0 breaks in 42,000 fuzz cases and in 12,000 probes each | explicit opt-in only; one extra round trip per interpolated statement (not measured); no statement written ahead of an unread reply that may change the mode or the character set; one task per connection; unknown character sets refused; the bound is this budget and this oracle; known value differences from binding (table above) accepted by the caller |
| `hex` + state read back before each statement | passes on both servers | as above, plus: templates with a backslash or a non-ASCII byte are refused, ill-formed text is refused, introducer literals keep their own character set |
| any `ok` tracker with `hex` | fails only the tracking gate (78.20% and 93.47% for the client character set); no structural break in the probes | Reject by the frozen rule as written |

**MariaDB** (10.11.20 and 11.8.10 tested)

| configuration | frozen-rule result | preconditions that would apply |
| --- | --- | --- |
| `escape` + OK-packet tracking (the default configuration) | fails on both servers (tracked state right in 67.47% of sequences; 448 probe breaks) | Reject for this configuration |
| `escape` + OK-packet tracking with re-read after ERR and reset | fails (89.80%; 221 probe breaks) | Reject for this configuration |
| `escape` + state read back before each statement | passes on both servers: 0 breaks in 42,000 fuzz cases and in 12,000 probes each | explicit opt-in only; same preconditions as for MySQL; `ORACLE` and the legacy composite modes are read as implying `ANSI_QUOTES`; MariaDB 11.8's handshake OK packet state must not be used as the starting state |
| `hex` + state read back before each statement | passes on both servers | as above, plus the `hex` limits |
| any `ok` tracker with `hex` | fails only the tracking gate (80.20% and 93.33%); no structural break in the probes | Reject by the frozen rule as written |

If no configuration that reads the state before each statement is acceptable, the rule's "otherwise" applies to both profiles: Reject, and the profile has no parameterised queries through interpolation.
