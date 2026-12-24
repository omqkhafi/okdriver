// The second client of the fault runs: Bun's own SQL client, on a direct connection, never through the
// proxy. Node has no built-in one, so there it is asked through a child process of bun.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { builtInMonitor } from "../../conformance/host.ts";
import type { Monitor, Target } from "../../src/verify/index.ts";

export async function openObserver(target: Target): Promise<Monitor> {
  if (typeof (globalThis as { Bun?: unknown }).Bun !== "undefined") return builtInMonitor(target);
  const child = spawn("bun", [fileURLToPath(new URL("fault-observer-child.ts", import.meta.url)), JSON.stringify(target)], { stdio: ["pipe", "pipe", "inherit"] });
  const waiting: ((line: string) => void)[] = [];
  createInterface({ input: child.stdout }).on("line", (line) => waiting.shift()?.(line));
  child.on("exit", () => {
    for (const each of waiting.splice(0)) each(JSON.stringify({ error: "the observer process ended" }));
  });
  return {
    client: "Bun.sql (child process)",
    run: async (sql) => {
      const answer = new Promise<string>((resolve) => waiting.push(resolve));
      child.stdin.write(`${JSON.stringify(sql)}\n`);
      const { rows, error } = JSON.parse(await answer) as { rows?: unknown[][]; error?: string };
      if (error !== undefined) throw new Error(`observer: ${error}`);
      return rows!;
    },
    close: async () => void child.stdin.end(),
  };
}
