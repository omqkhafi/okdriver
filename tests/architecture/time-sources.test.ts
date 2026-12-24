// Every source of time, order and chance in the code the simulator runs (ADR 077). A run is the same on
// every runtime only while each of these is the simulator's or cannot change the trace. A new one fails
// here: say how the simulator controls it, then add it to the table.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { tokenize } from "./scan.ts";

const ROOT = join(import.meta.dir, "../..");
const FOLDERS = ["src/platform", "src/engines", "src/transports"];

/** Globals and members that read a clock, order work, draw chance or do input and output. */
const WORDS = [
  "setTimeout", "setInterval", "setImmediate", "clearTimeout", "clearInterval", "queueMicrotask", "nextTick",
  "requestAnimationFrame", "performance", "Date", "hrtime", "crypto", "FinalizationRegistry", "WeakRef",
  "Atomics", "fetch", "WebSocket", "process", "Bun", "Deno", "scheduler",
];
/** Members that count only after their object. */
const MEMBERS = ["Math.random", "AbortSignal.timeout", "AbortSignal.any", "Promise.race", "Promise.any"];

function sources(): { readonly file: string; readonly found: Record<string, number> }[] {
  const out: { file: string; found: Record<string, number> }[] = [];
  for (const folder of FOLDERS)
    for (const entry of readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
      const path = join(entry.parentPath, entry.name);
      const tokens = tokenize(readFileSync(path, "utf8"));
      const found: Record<string, number> = {};
      const count = (name: string) => (found[name] = (found[name] ?? 0) + 1);
      tokens.forEach((token, at) => {
        if (token.kind === "string" && token.value.startsWith("node:") && ["from", "("].includes(tokens[at - 1]?.value ?? "")) count(token.value);
        if (token.kind !== "ident") return;
        // `ReturnType<typeof setTimeout>` is a type, and `options.process` is someone's own member.
        if (tokens[at - 1]?.value === "typeof") return;
        const owner = tokens[at - 1]?.value === "." ? tokens[at - 2]?.value : undefined;
        if (owner !== undefined && MEMBERS.includes(`${owner}.${token.value}`)) count(`${owner}.${token.value}`);
        else if (WORDS.includes(token.value) && (owner === undefined || owner === "globalThis")) count(token.value);
      });
      if (Object.keys(found).length > 0) out.push({ file: relative(ROOT, path), found });
    }
  return out.sort((a, b) => (a.file < b.file ? -1 : 1));
}

// Controlled by the simulator, which replaces the global for the length of a run: setTimeout, setInterval,
// clearTimeout, clearInterval, performance.now, Date.now. Left real: queueMicrotask (every microtask has
// run before time moves) and Promise.race (the order in which its promises settle is the simulator's).
// Not run by the simulator: node:net (the network is simulated), node:sqlite, fetch and WebSocket (the
// SQLite engines have no wire server here).
const KNOWN: Record<string, Record<string, number>> = {
  "src/engines/sqlite-service/hrana-http.ts": { fetch: 1 },
  "src/engines/sqlite-service/hrana-ws.ts": { WebSocket: 9 },
  "src/engines/sqlite/node.ts": { "node:sqlite": 1 },
  "src/platform/client.ts": { "Promise.race": 1, clearTimeout: 1, setTimeout: 2 },
  "src/platform/connection-pool.ts": { Date: 2, performance: 1, setTimeout: 1 },
  "src/platform/coordinator.ts": { clearTimeout: 1, performance: 1, setTimeout: 1 },
  "src/platform/embedded-session.ts": { queueMicrotask: 2 },
  "src/platform/service-session.ts": { "Promise.race": 1, clearTimeout: 1, queueMicrotask: 2, setTimeout: 1 },
  "src/platform/wire-session.ts": { clearInterval: 1, clearTimeout: 6, queueMicrotask: 1, setInterval: 1, setTimeout: 4 },
  "src/transports/tcp.ts": { "node:net": 1 },
};

test("no new source of time, order or chance in the driver", () => {
  expect(Object.fromEntries(sources().map((source) => [source.file, source.found]))).toEqual(KNOWN);
});
