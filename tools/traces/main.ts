// The golden traces of traces/ (ADR 080). Needs Docker, bun and `cd conformance && bun install`.
//
//   bun tools/traces/main.ts capture <target ...|all> [--jobs n]   records again and writes traces/
//   bun tools/traces/main.ts check <target ...|all> [--jobs n]     records again and compares; writes nothing
//   bun tools/traces/main.ts count                                 the cost of each scenario of our driver
//
// A target is a server target of tools/matrix/targets.json. Each is started, on a fresh container, and
// removed again. `capture` is for a person who then reads the diff; no job runs it.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { mysql } from "../../src/engines/mysql/index.ts";
import { postgres } from "../../src/engines/postgres/index.ts";
import { count } from "../../src/verify/recorder/index.ts";
import { Stack } from "../matrix/docker.ts";
import { startServer } from "../matrix/servers.ts";
import { server as address } from "../../tests/contract/wire.ts";
import { disagreement, record } from "./check.ts";
import { directory, file, scenariosOf, SERVERS, contractServers, type Server } from "./list.ts";

const ENGINES = { postgres, mysql, mariadb };

/** What a failed scenario said: the error's own lines, without the stack. */
const brief = (error: unknown): string => {
  const lines = (error as Error).message.split("\n").filter((l) => !/^\s*(at |\d+ \||\^)/.test(l) && l.trim() !== "");
  return lines.slice(0, 12).join("\n");
};

async function one(mode: "capture" | "check", target: Server): Promise<boolean> {
  const stack = new Stack(`trace-${target.id}`);
  const problems: string[] = [];
  try {
    const started = address((await startServer(stack, target.engine, target.image)).address)!;
    const at = { ...started.endpoint, user: started.credentials.user, database: started.credentials.database! };
    const scenarios = scenariosOf(target);
    mkdirSync(directory(target), { recursive: true });
    for (const scenario of scenarios) {
      try {
        const trace = await record(scenario, at, ENGINES[scenario.engine]);
        if (mode === "capture") writeFileSync(file(target, scenario.name), trace);
        else {
          const difference = disagreement(target, scenario, trace);
          if (difference !== undefined) problems.push(difference);
        }
      } catch (error) {
        problems.push(`${target.id} ${scenario.name}: did not run: ${brief(error)}`);
      }
    }
    for (const name of readdirSync(directory(target))) {
      if (scenarios.some((s) => `${s.name}.trace` === name)) continue;
      if (mode === "capture") rmSync(`${directory(target)}/${name}`);
      else problems.push(`${target.id} ${name}: no scenario of that name runs on this server`);
    }
    console.log(`${target.id}: ${scenarios.length} scenarios, ${problems.length === 0 ? (mode === "capture" ? "captured" : "equal") : `${problems.length} failed`}`);
  } finally {
    stack.down();
  }
  for (const problem of problems) console.error(problem);
  return problems.length === 0;
}

function child(mode: string, id: string): Promise<boolean> {
  return new Promise((done) => {
    const run = spawn(process.execPath, [process.argv[1]!, mode, id], { stdio: "inherit" });
    run.on("close", (code) => done(code === 0));
  });
}

const args = process.argv.slice(2);
const mode = args.shift();
const i = args.indexOf("--jobs");
const jobs = i < 0 ? 1 : Number(args.splice(i, 2)[1]);

if (mode === "count") {
  console.log("| server | scenario | messages (client/server) | bytes (client/server) | unsized | writes | round trips |");
  console.log("| --- | --- | --- | --- | --- | --- | --- |");
  for (const target of contractServers())
    for (const s of scenariosOf(target).filter((x) => x.kind === "okdriver")) {
      if (!existsSync(file(target, s.name))) throw new Error(`${target.id} ${s.name}: no trace`);
      const c = count(readFileSync(file(target, s.name), "utf8"));
      console.log(`| ${target.id} | ${s.name} | ${c.messages.client}/${c.messages.server} | ${c.bytes.client}/${c.bytes.server} | ${c.unsized} | ${c.writes} | ${c.roundTrips} |`);
    }
} else if (mode === "capture" || mode === "check") {
  const chosen: readonly (Server | undefined)[] = args.includes("all") ? SERVERS : args.map((id) => SERVERS.find((s) => s.id === id));
  if (chosen.length === 0 || chosen.includes(undefined)) {
    console.error(`targets: all, or ${SERVERS.map((s) => s.id).join(", ")}`);
    process.exit(2);
  }
  const queue = [...(chosen as Server[])];
  let ok = true;
  const work = async (): Promise<void> => {
    for (let target = queue.shift(); target !== undefined; target = queue.shift()) ok = (jobs > 1 ? await child(mode, target.id) : await one(mode, target)) && ok;
  };
  await Promise.all(Array.from({ length: Math.max(1, jobs) }, work));
  process.exit(ok ? 0 : 1);
} else {
  console.error("the commands are capture, check and count");
  process.exit(2);
}
