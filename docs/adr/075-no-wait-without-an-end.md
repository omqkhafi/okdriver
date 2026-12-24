# 075. No wait without an end: a statement cut off on its way, and a signal for transaction()

## Status

Proposed

It extends ADR 067: it changes what decision 8 takes as evidence, closes the untested upload of its
"Consequences", and adds an option to the `transaction()` of its decision 7. Spec area: Driver Contract.

## Context

The fault runs (ADR 073) found two waits that never end. A statement whose bytes stop between Parse
and Sync leaves PostgreSQL `active` for as long as it waits for the rest, so the check of a silent
statement leaves it alone. Behind a declared pooler that check is off, and `transaction()` took no
signal for its own BEGIN and COMMIT.

The check was also wrong the other way. A server that is still reading a request says that it runs
nothing, so a large statement on a slow link was given up as dead on all three wire engines.

What a second connection of the same role, not a superuser, reads about the first [V EV-0249, EV-0250]:

| The server | PostgreSQL 14 and 19 (`state`, `wait_event_type`, `wait_event`) | MySQL 8.4, MariaDB 11.4 (`command`) |
| --- | --- | --- |
| has nothing to do | `idle`, `Client`, `ClientRead` | `Sleep` |
| reads a statement, before its first message or packet is whole | `idle`, `Client`, `ClientRead` | `Sleep` |
| has read the Parse and waits for the rest | `active`, `Client`, `ClientRead` | has no such state: `Sleep` |
| runs a long query | `active`, `Timeout`, `PgSleep` (or no wait at all) | `Query` |
| waits for a lock | `active`, `Lock`, `relation` | `Query` |
| writes a result that the client does not read | `active`, `Client`, `ClientWrite` | `Query` |

## Decision

### The silent statement

1. **A PostgreSQL backend that waits to read from its client runs nothing.** `wait_event =
   'ClientRead'` is "not running", whatever `state` says. `ClientWrite` and every other wait are
   read as before. With `track_activities` off, `state` is `disabled` and the wait is still shown.
2. **Bytes still leaving are progress.** `Transport` gains one optional method, `sending()`: true
   while bytes written are still in this process. While it is true, and at the first look after it
   turned false, the count of "not running" answers starts over. An answer that arrives from the side
   connection while it is true does not count. A transport without it is read as sending nothing.
3. **The kernel's bytes are not seen** [V EV-0251]. What the operating system has taken and not yet
   delivered does not show. A request whose last part takes longer to arrive than two checks, with
   the server silent meanwhile, is still given up, with outcome `unknown`: a few MiB at default
   settings need a link below about 100 KiB/s. `suspectAfterMs` raises the bound, `false` removes it.

### A signal for transaction()

4. **`transaction(work, { signal })`**, on the pool and on a held connection. It ends the waits that
   are the driver's own: for admission and a connection, BEGIN, the statements nobody awaited,
   COMMIT and ROLLBACK.
5. **It cancels no statement of the callback.** Those take their own signal. Once it has fired no
   further statement of the transaction is sent (`abort-before-send`), and the callback is waited for
   as before.
6. **Before COMMIT is sent** the call rejects with `AbortError`, condition `transaction-aborted`, and
   says `rolled-back` only for what the driver saw: every statement of the callback is answered, none
   of them ended the transaction, and the driver's ROLLBACK is answered, or the connection was
   discarded with no statement unanswered. A statement left unanswered when the connection is given
   up, or whose connection was lost before its answer, makes `statementOutcome` and
   `transactionState` `unknown`, with `retry: "never"`. A ROLLBACK that the server refused, on a
   connection that stays, is `unknown` too. The error of a callback that also failed is the `cause`.
   An end that the server made (ADR 067 decision 12) is reported first, also where the statement's
   answer arrives only behind the driver's ROLLBACK, as on an engine that pipelines. A signal that had
   fired before the call, or while it was queued, keeps `abort-before-send` and
   `abort-while-queued`.
7. **Once COMMIT is sent, never a plain abort:** `CommitOutcomeUnknownError`, with its token where
   one was captured. No server cancel is sent: a COMMIT cut short is what could not be told apart. A
   COMMIT already answered stands.
8. **An answer owed means the connection is discarded.** A signal that fires while BEGIN, COMMIT,
   ROLLBACK or an unawaited statement is unanswered gives the connection up: it never goes back to the
   pool, and no background wait holds it. A held handle then reads `closed`. A discard says nothing of
   what an unanswered statement did: the server may have run it, a COMMIT written by hand or a
   statement that commits implicitly included. So the call reports `unknown` (decision 6), and
   `CommitOutcomeUnknownError` for the driver's own COMMIT (decision 7). A statement whose answer
   already said that it ended the transaction is reported instead.
9. **A ROLLBACK asked after the signal fired is waited for at most `cancelTimeoutMs`,** then the
   connection is discarded. A healthy connection is kept, and a dead one does not hold the caller.
10. **Services and embedded engines take the same option.** libSQL and Turso discard the session as
    the wire engines do, so it means the same. D1 and Durable Objects have no `transaction()` and
    refuse it with `unsupported-capability` as before. An embedded library that answers at once
    cannot be interrupted in a call; the signal is checked between them.

## Consequences

- A MySQL, MariaDB or PostgreSQL upload no longer dies while its bytes leave the process.
- A cut-off PostgreSQL statement is discarded after two checks, 60 seconds by default.
- A large parameter on PostgreSQL, safe before because the backend said `active`, now rests on
  decision 2, and on decision 3 for its last part.
- `Transport` has one more optional member, and `TransactionOptions` one more field.
- An abort during BEGIN costs a connection.

## Not done

- A link that stops and keeps bytes in this process is not concluded on: `sending()` stays true. The
  operating system's own retransmission limit, or the caller's signal, ends the wait.
- Behind a pooler the check stays off (ADR 067): without a signal a lost answer is waited for.
- The release behind a COMMIT is not the caller's wait. A lost answer to its reset behind a session
  pooler keeps that connection busy, and later calls end at the queue deadline.
- A statement of the callback without a signal of its own is waited for.
- A signal that fires while an unawaited statement is waited for discards at once, so an answer just
  behind it is not seen: the call reads `unknown` where a healthy server would have said more.
- On PostgreSQL a statement written behind a hand-written `COMMIT` or `ROLLBACK` runs outside the
  transaction (ADR 067). The state reported is the transaction's, not that statement's.
- TLS and a transport over a proxy were not run: there is neither yet.

## Basis

ADR 049, 064, 067, 071, 073; constitution principles 1, 6, 8 and 10.
