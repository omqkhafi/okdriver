// Allowed project-to-project edges for `src/`.
//
// Copied from the reference list in ADR 042 (docs/adr/042-repository-layout.md),
// which encodes roadmap section 4:
//   - `platform` references nothing.
//   - `transports`, `engines/postgres`, `engines/mysql-family`, `engines/sqlite`, `verify`,
//     `compile` and `adapters` reference `platform`.
//   - `engines/mysql` and `engines/mariadb` reference `engines/mysql-family` and `platform`.
//   - Engines never reference each other.
//
// ADR 071 adds `engines/sqlite-service`, the SQLite-family service engines, and their four entries.
//
// ADR 047 adds `entry/<name>`: an entry references its engine, the platform and the transports it needs.
// Keys and values are project folders relative to `src/`. A project may always import
// from itself. `src/*/tsconfig.json` `references` must equal this table (edges.test.ts).
export const ALLOWED_EDGES = {
  platform: [],
  transports: ["platform"],
  "engines/postgres": ["platform"],
  "engines/mysql-family": ["platform"],
  "engines/mysql": ["engines/mysql-family", "platform"],
  "engines/mariadb": ["engines/mysql-family", "platform"],
  "engines/sqlite": ["platform"],
  "engines/sqlite-service": ["platform"],
  verify: ["platform"],
  compile: ["platform"],
  adapters: ["platform"],
  "entry/postgres": ["engines/postgres", "platform", "transports"],
  "entry/mysql": ["engines/mysql", "platform", "transports"],
  "entry/mariadb": ["engines/mariadb", "platform", "transports"],
  "entry/sqlite": ["engines/sqlite", "platform"],
  "entry/d1": ["engines/sqlite-service", "platform"],
  "entry/durable-objects": ["engines/sqlite-service", "platform"],
  "entry/libsql": ["engines/sqlite-service", "platform"],
  "entry/turso": ["engines/sqlite-service", "platform"],
} as const satisfies Record<string, readonly string[]>;

export type ProjectId = keyof typeof ALLOWED_EDGES;

// External (non-relative) specifiers a project may import, matched exactly. This includes
// `node:` and `bun:` specifiers. The transport uses `node:net` (ADR 050); the SQLite engine loads its
// bindings (ADR 046 decision 2). Everything else imports nothing external.
export const EXTERNAL_ALLOWLIST = {
  platform: [],
  transports: ["node:net"],
  "engines/postgres": [],
  "engines/mysql-family": [],
  "engines/mysql": [],
  "engines/mariadb": [],
  "engines/sqlite": ["bun:sqlite", "node:sqlite", "better-sqlite3"],
  "engines/sqlite-service": [],
  verify: [],
  compile: [],
  adapters: [],
  "entry/postgres": [],
  "entry/mysql": [],
  "entry/mariadb": [],
  "entry/sqlite": [],
  "entry/d1": [],
  "entry/durable-objects": [],
  "entry/libsql": [],
  "entry/turso": [],
} as const satisfies Record<ProjectId, readonly string[]>;

export interface Policy {
  edges: Readonly<Record<string, readonly string[]>>;
  externals: Readonly<Record<string, readonly string[]>>;
}

export const DEFAULT_POLICY: Policy = {
  edges: ALLOWED_EDGES,
  externals: EXTERNAL_ALLOWLIST,
};
