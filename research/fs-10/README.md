# FS-10: can queries be compiled at build time without the TypeScript API?

Research only, a **toy study**. This folder holds a toy `sql` tag, an extractor, a validator, a corpus and the runs. It changes
no OKDriver source, test, ADR or root file. The only files outside it are `spec/evidence/EV-0100.json` to `EV-0102.json`.
Spec area: none yet. Feature record: none (research). Owner decision: adoption waits for a re-run on the real query API.

Roadmap row FS-10: extractor for tagged templates plus validation against a schema snapshot; measure coverage of real query
shapes, false positives and build cost; adopt if it handles static and fragment-composed queries with no false positives on
the test corpus.

Base: `origin/main` at `d39b747`. Run date 2026-12-23 (UTC).

## Result

**Outcome (b)** of the rules hashed before the toy was written (`rules.json`, `results/rules.sha256`). Yes, on this corpus:
the extractor uses no TypeScript compiler API, reports all 83 finite queries, refuses all 12 dynamic ones, and has 0 false
positives. The gaps are named below. No shape needed the type checker.

| class | label | queries | reported | refused | misreported |
| --- | --- | ---: | ---: | ---: | ---: |
| static | extract | 24 | 24 | 0 | 0 |
| fragment-composed | extract | 11 | 11 | 0 | 0 |
| conditional | extract | 10 | 10 | 0 | 0 |
| list, IN, multi-row | extract | 9 | 9 | 0 | 0 |
| identifier | extract | 4 | 4 | 0 | 0 |
| raw escape hatch | extract | 1 | 1 | 0 | 0 |
| MySQL, MariaDB, SQLite | extract | 9 | 9 | 0 | 0 |
| planted mistakes and one control | extract | 15 | 15 | 0 | 0 |
| dynamic | refuse | 12 | 0 | 12 | 0 |
| traps | safe | 21 | 14 | 7 | 0 |

"Reported" means that every statement the toy runtime rendered for that query is one of the extractor's variants, with the
same parameter count. 116 queries, 186 rendered statements [V EV-0100]. In `results/coverage.md` the class `fragment` is
"fragment-composed" and its one `safe` row is counted under traps here.

| false positives and negatives (marked API) | count |
| --- | ---: |
| misreported queries | 0 |
| validator errors on a statement PostgreSQL 19.0 accepts, or on a variant no input produces | 0 |
| mistakes PostgreSQL rejects that the validator did not report as an error | 1 (`onlyWhenBoth`) |
| finite queries refused | 0 |
| variants predicted that no input produces (all from conditions that are tied but written differently) | 8 |

**The one miss is chosen.** The extractor cannot know that two differently written conditions are tied, so it predicts
combinations that cannot happen. The validator calls a finding an error only when every variant has it, or every variant of
one branch has it; otherwise it is a note. Reporting notes as errors would have added 4 false errors. The price is that a
real mistake that needs two branches at once (`onlyWhenBoth`) is only a note.

**Read the zero with care.** The corpus and the extractor have one author. During development, five cases that I added by
reading my own code each failed: three misreports (an `as const` object changed through an alias, a `push` onto an
`as const` array, a helper inlined twice with a local condition) and four false errors across `MERGE` and
`RETURNING old, new`. All were fixed before the recorded run. That rate says more holes are likely.

## Build cost

1,008 queries (1,548 variants) in 108 files, copies of the corpus without the dynamic and trap files; 7 fresh processes each;
4 CPUs, 16 GB, Linux 6.18. Validation runs with no memo [V EV-0102].

| ms, median (worst) | Bun 1.5.0 | Node 24.24.0 |
| --- | ---: | ---: |
| whole process | 200 (225) | 578 (874) |
| load parser, extractor, WASM grammar | 33 (43) | 34 (69) |
| extract | 61 (69) | 107 (124) |
| validate | 81 (107) | 110 (120) |
| peak RSS, MB | 132 (140) | 401 (477) |

The files are tiny (about 9 queries each, little other code). A real project parses far more code per query, and this does
not measure that. Node's process time holds startup and type stripping beyond the three parts; it was not broken down.

## The extractor and why it is built this way

- **Parser: `oxc-parser` 0.164.0.** A full ESTree AST with spans and TypeScript annotations, the same package on Bun and Node,
  and no TypeScript compiler. `Bun.Transpiler` gives imports, exports and transformed text but no AST, and is Bun only. A hand
  scanner would have to get template nesting, regular expressions and lexical scope right, and each mistake there is a silent
  misreport. It is a native, per-platform dependency: fine for a build tool, and it must stay out of the runtime package
  (zero runtime dependencies).
- **Resolution** (`extractor/extract.ts`): lexical scopes, `const` bindings, relative imports, `as const` lookup tables,
  ternaries, and local fragment functions inlined with their arguments. Everything else is refused with a reason.
- **Validation** (`extractor/validate.ts`): placeholder form and count for every engine (`$n` for PostgreSQL, `?` for MySQL,
  MariaDB, SQLite), skipping strings and comments; table and column names for PostgreSQL with `libpg-query` 18.3.0, against
  `schema/snapshot.json`, captured from PostgreSQL 19.0.

## The toy API

```ts
import { run, sql } from "../api/postgres.ts";           // the import path names the engine

const alive = sql`u.deleted_at is null`;                  // a fragment
run(sql`select id from users u
  where u.id = ${id}                                      -- a bound value
    and ${sql.use(alive)}                                 -- SQL inside SQL: always marked
    ${sql.use(admin ? sql`and role = 'admin'` : sql.empty)}
  order by ${sql.use(sql.id("created_at"))}`);
```

Also `sql.list(values)`, `sql.join(fragments, separator)`, `sql.raw(text)` and the query door `run(fragment)`.

## The constraints a real query API must keep to stay extractable

This is the main output. Each is a rule that the toy needed.

1. **SQL inside SQL is marked at the slot, and the runtime enforces it.** A slot is a bound value unless written
   `sql.use(...)`, and a fragment in a bare slot throws. So a bare slot is a parameter by construction. Without the marker,
   the same corpus gives 16 misreported queries if unknown slots are trusted as values, or 6 refused finite queries
   (bulk writes and `= any`) if they are refused [V EV-0101]. Types alone do not help an extractor that does not run the type
   checker.
2. **The query door is syntactically separate from a fragment**, and is recognised from its import. A method on a handle
   (`db.query(...)`) cannot be told from any other method without types. A door passed around as a value is reported as
   escaped; one reached through `import * as` is not seen at all, silently.
3. **The engine is named by the import.** Placeholder form and identifier quoting follow from it.
4. **SQL lives in `const`.** No `let`, no `var`, no accumulation by reassignment. Write conditions as ternaries in the slot.
5. **Lookup tables and fragment arrays are `as const` and are only read** (`T.key`, `T[k]`, `sql.join(T, …)`, `T.map`).
   Any other use of the name is refused. This is checked inside the declaring file only.
6. **A fragment function is local or imported by a relative path, has plain parameters, and is `const` declarations plus one
   `return`.** A fragment received as a parameter is refused, as is one returned by a method or a registry.
7. **Variable-length parts have one shape.** `sql.list(values)` and `sql.join(rows.map(fn), sep)` with no branch inside `fn`.
   Both refuse an empty input at run time. Prefer `= any(${ids})` on PostgreSQL: one text, one parameter.
8. **Identifiers and raw text are constants** (or a finite choice of constants). A run-time column or table name is refused,
   even when its type is a finite union. Write a lookup table.
9. **Conditions that are tied should be written the same way**, as a `const` or an unassigned parameter. Member reads
   (`options.archived`) are never tied.
10. **Independent conditions multiply.** The toy refuses above 256 variants (8 independent optional filters).
11. **Undefined is not a value.** The runtime throws, so a missing lookup key cannot silently become a parameter.

What these cost: the marker is noise at every composition point; the imperative builders that produce most of OKModel's SQL
today (`results/shapes.md`) cannot be extracted at all, so build-time checking would cover only what users write with the tag.

## Gaps

- `onlyWhenBoth`: a mistake that needs two branches is a note, not an error.
- Refused though finite: `let` accumulation, `push` onto a local array, a namespace import of fragments.
- Names are not checked for MySQL, MariaDB or SQLite, nor inside `MERGE`. Types, functions and grouping are not checked at all.
- Unqualified table names are looked up in `public` only.
- A column of a function, a catalog table or `SELECT *` over either is accepted unchecked.

## Proposed decision

Nothing here is decided.

| # | for | proposal | basis |
| --- | --- | --- | --- |
| 1 | P9 public API | Mark composition at the slot (`sql.use` or another spelling) and make the runtime refuse an unmarked fragment. Decide this before the tag is public: adding it later breaks every composed query. | constraint 1 [V EV-0101] |
| 2 | P9 public API | A query door that is recognisable from syntax and import, and one import path per engine. | constraints 2, 3 |
| 3 | P9 public API | Ship `list`, `join`, `id`, `raw`, `empty`; no `&&` or array-building form of composition. | constraints 4 to 8 |
| 4 | `@okdriver/compile` | Feasible without the TypeScript API. Use an AST parser (`oxc-parser` here) as a build-time dependency only, never in the runtime package. | coverage [V EV-0100]; zero runtime dependencies |
| 5 | `@okdriver/compile` | Refuse rather than guess; report a finding as an error only under the one-branch rule. | 0 false errors against 4 |
| 6 | `@okdriver/compile` | Do not adopt yet. Re-run on the real query API, with a corpus and attack cases written by someone other than the extractor's author, and with an oracle on each engine. | owner decision; the five development failures |
| 7 | `@okdriver/compile` | Decide the name checker then: a PostgreSQL grammar older than the server calls new syntax an error, and the other engines have none here. | not verified below |

## Method and reproduction

- `rules.json` was hashed and committed before the toy API, extractor or corpus existed. The recorded run is from commit
  `eccd4a3` of the pull request branch; one dead helper in `score.ts` was removed afterwards and `bun test ./checks.ts` still passes.
- Text oracle: the toy runtime, running every corpus function with inputs that take every branch. Name oracle: PostgreSQL 19.0
  `PREPARE` of every rendered PostgreSQL statement (`results/oracle.json`). Image
  `postgres@sha256:a3b48114862b375a73475637947e96ac529f8833eb805f85e9b3c7257e5f03e8`.
- In this folder: `bun install`, `bun scripts/snapshot.ts` and `bun scripts/score.ts` (Docker), `bun scripts/cost.ts <empty dir>`
  and the same with Node 24, `bun test ./checks.ts` (no Docker); typecheck with `bunx tsc -p research/fs-10/tsconfig.json`
  from the root. CI runs none of these: the harness needs this folder's dependencies.

## Deviations

- Development runs of `score.ts` came before the recorded run and changed the toy. Besides the five failures above: a corpus
  case had `\'` inside a JS template, which renders broken MySQL, so the validator's error was right and the case was fixed;
  the unmarked modes did not drop `sql.use`; and conditions on member reads were tied, which could drop a real variant.
  `rules.json` did not change.
- The rules name the classes `static` and `composed`; the corpus splits `composed` into the other `extract` rows above.
- The outcomes (a) and (b) of the rules overlap when everything is reported and a gap is also named. The frozen precedence
  takes (b).

## Not verified

- Anything about the real query API, which does not exist.
- MySQL, MariaDB and SQLite servers: their statements never ran. The one planted MySQL mistake is judged by its label.
- Holes known from reading the code and not run: an exported `as const` table changed from another file through a cast;
  code that edits a fragment's parts; a branch that can never run, whose mistake would still be an error.
- Valid PostgreSQL outside the corpus that the validator may reject. In particular, the grammar is PostgreSQL 18, so syntax
  new in 19 would be a false syntax error.
- A `search_path` other than `public`, views, temporary tables, partitions.
- Build cost on a real codebase, incremental builds and watch mode.
- The extractor and validator on platforms other than Linux x64.
- The inventory of OKModel and OKEngine shapes: an agent's reading, with estimated proportions.

## Not done

- Emitting anything: no generated manifest, no result or parameter types, no named statements (ADR 058).
- Parameter and result types from the snapshot; dollar quoting and `?` handling inside `sql.raw`.
- A runtime check that the statement sent is one the build saw.
