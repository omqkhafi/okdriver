# One pool per process

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

```ts
export const handler = async () => { const pool = createPool(url); ... }; // a pool per request
```

## Good

```ts
const pool = createPool(url); // module scope, created on first use, not at import (see no top-level I/O)
```

## How to measure

Connections opened per N requests, exact, from the server's connection count.

## Source

<https://www.postgresql.org/docs/current/runtime-config-connection.html>
