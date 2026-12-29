// The declared part of the planner (ADR 078): what a test or a job reads from disk or starts as a
// process, which the import graph cannot see. Everything else is taken from the graph.
// `plan.test.ts` fails when a file that a test loads reads the disk and has no line here, and when a
// tracked file matches no rule.

/** Globs a module reads. Every test or job that imports the module inherits them. */
export const READS: Readonly<Record<string, readonly string[]>> = {
  // tests/
  "tests/architecture/bundle.test.ts": ["src/**", "tests/architecture/fixtures/**"],
  "tests/architecture/bundle.ts": [],
  "tests/architecture/check.ts": ["src/**"],
  "tests/architecture/edges.test.ts": ["src/**"],
  "tests/architecture/graph.test.ts": ["src/**", "tests/architecture/fixtures/**"],
  "tests/architecture/literals.test.ts": [],
  "tests/architecture/time-sources.test.ts": ["src/platform/**", "src/engines/**", "src/transports/**"],
  "tests/contract/fault-observer.ts": ["tests/contract/fault-observer-child.ts"],
  "tests/contract/fault-proxy-faults.test.ts": ["tests/contract/fault-plants.ts"],
  "tests/contract/fault-run.ts": [],
  // The golden traces of the series that the CI job `contract` runs (ADR 080). A trace of another series is
  // read only by tools/traces/traces.test.ts and tools/gen-protocol/damaged.test.ts.
  "tests/contract/golden-mariadb.test.ts": ["traces/mariadb/11.4/**"],
  "tests/contract/golden-mysql.test.ts": ["traces/mysql/8.4/**"],
  "tests/contract/golden-postgres.test.ts": ["traces/postgres/19/**"],
  // The schema of a trace, the server's lines, and the reference drivers' script, run as a process with the
  // packages of conformance/.
  "tests/contract/recorder-auth.test.ts": ["spec/wire-trace.schema.json", "tests/contract/pg_hba.logins.conf", "conformance/record.ts", "conformance/package.json", "conformance/bun.lock"],
  "tests/contract/recorder.test.ts": ["tests/contract/recorder-run.ts"],
  "tests/contract/servers.test.ts": ["tests/contract/**"],
  // Built and run as processes. A file named here is loaded, imports and all; a glob is only read.
  "tests/contract/service-workerd.test.ts": ["tests/contract/workerd/run.mjs", "tests/contract/workerd/worker.ts", "tests/contract/workerd/bun-test.ts"],
  "tests/contract/session-conditions.test.ts": ["spec/*/session-contract/**"],
  "tests/contract/sqlite-session.test.ts": [],
  "tests/contract/service-turso.test.ts": [],
  "tests/contract/verify-coverage.test.ts": ["spec/driver-contract/**"],
  "tests/contract/verify-faults.test.ts": [],
  "tests/contract/verify-report.test.ts": ["conformance/results/**", "spec/conformance-report.schema.json"],
  "tests/contract/vocabulary.test.ts": ["spec/error-taxonomy.schema.json", "spec/errors/**", "spec/driver-contract/**", "spec/contract.schema.json", "tests/contract/*.ts"],
  "tests/contract/workerd/run.mjs": [],
  "tests/matrix/blocked.test.ts": [],
  "tests/recorder/recorder.test.ts": ["spec/wire-trace.schema.json", "tools/wire-trace/main.ts"],
  "tests/security/node-register.mjs": ["tests/security/node-test.mjs"],
  "tests/security/node-run.mjs": ["tests/security/*.test.ts", "tests/security/node-register.mjs"],
  "tests/sim/sim.test.ts": ["tests/sim/fixed.ts", "tools/sim/main.ts"],
  // tools/
  "tools/change-stream/change-stream.test.ts": ["spec/change-stream/**", "spec/evidence/**"],
  "tools/contract/contract.test.ts": ["spec/contract.schema.json", "spec/samples/**", "spec/README.md", "docs/adr/**"],
  "tools/evidence/evidence.test.ts": ["**/*.md", "spec/evidence/**", "spec/features/**"],
  "tools/evidence/load.ts": [],
  "tools/gen-capabilities/gen-capabilities.test.ts": ["src/entry/*/capabilities.ts"],
  "tools/gen-capabilities/index.ts": ["spec/evidence/**", "spec/features/**"],
  "tools/gen-codec/check.ts": [],
  "tools/gen-codec/gen-codec.test.ts": ["spec/*/types/**"],
  "tools/gen-codec/generate.ts": ["tools/gen-codec/runtime/**"],
  "tools/gen-codec/index.ts": ["spec/*/types/**", "spec/type-contract.schema.json"],
  "tools/gen-errors/check.ts": ["spec/errors/**", "spec/error-taxonomy.schema.json"],
  "tools/gen-errors/gen-errors.test.ts": ["tools/gen-errors/generated/**", "spec/errors/**"],
  "tools/gen-errors/generate.ts": [],
  "tools/gen-errors/generated/errors.test.ts": ["spec/errors/samples/**"],
  "tools/gen-errors/index.ts": [],
  "tools/gen-matrix/gen-matrix.test.ts": ["spec/features/**", "spec/feature.schema.json", "spec/feature-inventory.schema.json"],
  "tools/gen-matrix/index.ts": ["spec/features/**"],
  "tools/gen-matrix/load.ts": ["spec/features/**", "spec/feature.schema.json", "spec/feature-inventory.schema.json"],
  "tools/gen-matrix/stubs.ts": [],
  "tools/gen-protocol/check.ts": ["spec/protocol/**"],
  "tools/gen-protocol/damaged.test.ts": ["traces/**", "spec/protocol/**", "src/engines/**", "src/platform/**"],
  "tools/gen-protocol/equal-mysql.test.ts": ["tools/gen-protocol/fixtures/**", "spec/protocol/mysql-family.json", "src/engines/mysql-family/**", "src/platform/**"],
  "tools/gen-protocol/equal.test.ts": ["tools/gen-protocol/fixtures/**", "spec/protocol/postgres.json", "src/engines/postgres/**", "src/platform/**"],
  "tools/gen-protocol/gen-protocol.test.ts": ["spec/protocol/**", "tools/gen-protocol/generated/**", "tools/gen-protocol/generate.ts", "tools/gen-protocol/targets.ts", "src/engines/*/reader.ts"],
  "tools/gen-protocol/generate.ts": [],
  "tools/gen-protocol/harness/chunks.ts": ["tools/gen-protocol/fixtures/**"],
  "tools/gen-protocol/harness/damage.ts": ["traces/**"],
  "tools/gen-protocol/harness/planted.ts": ["spec/protocol/**", "src/engines/**", "src/platform/**"],
  "tools/gen-session/session-contract.test.ts": ["spec/*/session-contract/**", "spec/session-contract.schema.json", "spec/errors/taxonomy.json"],
  "tools/matrix/report.test.ts": ["tools/matrix/targets.json", ".github/workflows/ci.yml"],
  "tools/schema/meta.ts": ["tools/schema/meta.schema.json"],
  // Reads the trace files it is given, and no file of the repository.
  "tools/wire-trace/main.ts": [],
  "tools/traces/check.ts": [],
  "tools/traces/files.ts": ["traces/**", "spec/wire-trace.schema.json"],
  "tools/traces/golden.ts": [],
  "tools/traces/list.ts": ["tools/matrix/targets.json"],
  // The reference drivers' scenarios, run as a process with the packages of conformance/.
  "tools/traces/reference.ts": ["conformance/traces.ts", "conformance/package.json", "conformance/bun.lock"],
  "tools/traces/traces.test.ts": ["traces/**", "tools/ci-plan/rules.ts", ".github/workflows/ci.yml"],
  "tools/schema/validate.test.ts": ["spec/**/*.schema.json"],
  "tools/ci-plan/plan.test.ts": [".github/workflows/**", "tools/ci-plan/alloc-jobs.json", "research/p2-t04/scripts/run.ts"],
  "tools/ci-plan/plan.ts": [],
  "tools/ci-plan/graph.ts": [],
  "research/p2-t04/scripts/run.ts": ["research/p2-t04/*.json", "research/p2-t04b/rules.json"],
  "conformance/failure.ts": [],
  "conformance/host.ts": [],
};

/**
 * Tests that check that a path exists (evidence sources, contract evidence, session contracts): a
 * deleted or renamed file runs them.
 */
export const EXISTENCE_CHECKS = ["tools/evidence/evidence.test.ts", "tools/contract/contract.test.ts", "tools/gen-codec/gen-codec.test.ts", "tools/gen-session/session-contract.test.ts"];

export interface Unit {
  /** Files whose import closure the job loads. */
  readonly roots: readonly string[];
  /** Files the job reads that nothing imports. */
  readonly reads?: readonly string[];
  /** Packages it runs that no file of the closure imports. */
  readonly packages?: readonly string[];
  /** Roots are taken as they are: their imports belong to another unit. */
  readonly shallow?: readonly string[];
}

/** The jobs of ci.yml, by what they load. `.bun-version` and ci.yml have rules of their own. */
export const JOBS = {
  // The smoke test, and the simulator (ADR 077), which the node and workerd jobs also run.
  node: { roots: ["tests/runtime/run.mjs", "tools/sim/main.ts"] },
  bun: { roots: ["tests/runtime/run.mjs"] },
  workerd: { roots: ["tests/runtime/worker.mjs", "tests/runtime/sim-worker.ts"], reads: ["tests/runtime/workerd.capnp", "tests/runtime/sim.capnp"], packages: ["workerd"] },
  security: { roots: ["tests/security/node-run.mjs", "tests/security/*.test.ts"] },
  // `files` of package.json is added by the planner: what is packed is read from there.
  pack: { roots: [], reads: ["package.json", "README*", "LICENSE*", "NOTICE", ".npmignore", ".gitignore", ".github/scripts/check-pack.mjs"] },
  perf: { roots: ["tools/perf-report/index.ts"], reads: ["PERF.md"] },
  conformance: { roots: ["conformance/run.ts", "conformance/adapters/okdriver.ts"] },
  fault: { roots: ["tests/contract/fault-run.ts", "tests/security/node-register.mjs"] },
  "alloc-postgres": { roots: ["research/p2-t04/scripts/alloc.ts"], reads: ["research/p2-t04/rules.json", "research/p2-t04/results/rules.sha256"] },
  "alloc-mysql": { roots: ["src/entry/mysql/index.ts", "research/p2-t04/scripts/direct-mysql.ts"], shallow: ["research/p2-t04/scripts/alloc-mysql.ts"], reads: ["research/p2-t04/rules-mysql.json", "research/p2-t04/results/rules-mysql.sha256"] },
  "alloc-mariadb": { roots: ["src/entry/mariadb/index.ts", "research/p2-t04/scripts/direct-mysql.ts"], shallow: ["research/p2-t04/scripts/alloc-mysql.ts"], reads: ["research/p2-t04/rules-mysql.json", "research/p2-t04/results/rules-mysql.sha256"] },
  "alloc-turso": { roots: ["research/p2-t04b/alloc.ts"], reads: ["research/p2-t04b/rules.json", "research/p2-t04b/rules.sha256"] },
} as const satisfies Record<string, Unit>;
export type JobName = keyof typeof JOBS;

/** The gate's own code: every allocation cell. */
export const GATE_CODE = ["research/p2-t04/scripts/run.ts", "research/p2-t04/rules-processes.json", "research/p2-t04/results/rules-processes.sha256", "tools/ci-plan/alloc-jobs.json"];

/**
 * Paths that may run nothing beyond the typecheck, each with the reason. A path that no test, no job
 * and no line here knows runs everything.
 */
export const QUIET: readonly (readonly [glob: string, why: string])[] = [
  ["**/*.md", "documentation: only the checks that read documents"],
  [".claude/**", "agent skills: no check reads them"],
  ["skills-lock.json", "agent skills: no check reads it"],
  ["research/**", "a study's record: its own tests, if it has any"],
  ["tools/gen-protocol/bench/**", "recorded benchmark data"],
  ["tools/matrix/**", "version and pooler matrix (matrix.yml, nightly)"],
  [".github/workflows/matrix.yml", "nightly workflow, not run on a pull request"],
  [".github/workflows/sim.yml", "nightly workflow, not run on a pull request"],
  [".github/workflows/fault.yml", "nightly workflow, not run on a pull request"],
  [".github/workflows/release.yml", "runs on a tag: the planner's tests check its wiring"],
  ["conformance/package.json", "reference drivers: conformance-reference, nightly"],
  ["conformance/bun.lock", "reference drivers: conformance-reference, nightly"],
  ["conformance/tsconfig.json", "reference drivers: conformance-reference, nightly"],
  ["conformance/adapters/**", "reference drivers: conformance-reference, nightly"],
  ["src/**/*.ts", "source that no entry, test or job loads yet: typecheck"],
  ["tests/**/*.{ts,mjs}", "code that no test or job loads: typecheck"],
  ["tools/**/*.ts", "code that no test or job loads: typecheck"],
  ["conformance/*.ts", "code that no test or job loads: typecheck"],
];
