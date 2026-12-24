# Conformance subjects

The runner is `src/verify` (ADR 072). This folder holds what runs it on real drivers: the adapters, the host (a second client and a TCP relay), the command and the committed reports. It has its own `package.json` and lockfile; nothing here is packed.

```
bun run.ts okdriver --check                     # no install needed
bun install --frozen-lockfile
bun run.ts pg postgres.js bun.sql drizzle mysql2 mariadb --out results/<date>
node run.ts better-sqlite3 --out results/<date> # Node 24; better-sqlite3 does not load on Bun
```

The servers are named by `OKDRIVER_PG`, `OKDRIVER_MYSQL` and `OKDRIVER_MARIADB`, as `host:port/user/database` with trust or an empty password. Give them a database that nothing else uses: some checks end other sessions of the server.

`record.ts` runs one script on `pg`, `mysql2` or `mariadb` for the wire recorder's login tests
(`tests/contract/recorder-auth.test.ts`, ADR 079). It is not part of the runner.

An adapter translates and never repairs (ADR 072 decision 3).
