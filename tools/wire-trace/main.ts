// Records a conversation through the fault proxy and reads traces back (ADR 079). Runs on Bun and Node.
//
//   bun tools/wire-trace/main.ts record --protocol postgres --to 127.0.0.1:5432 --out run.trace [--listen 6543] [--values]
//   bun tools/wire-trace/main.ts print run.trace
//   bun tools/wire-trace/main.ts compare a.trace b.trace       exit 1 where they differ
//   bun tools/wire-trace/main.ts count run.trace [--from mark] [--to mark]
//
// While recording, a line on standard input is a mark of that name. `stop`, Ctrl-C or SIGTERM ends it and
// writes the file. The connections through the proxy must be plaintext.
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { compare, count, parseTrace, Recorder, type Protocol, type TraceLine } from "../../src/verify/recorder/index.ts";
import { startProxy } from "../fault-proxy/proxy.ts";

const args = process.argv.slice(2);
const command = args.shift();
const flag = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : args.splice(i, 2)[1];
};
const has = (name: string): boolean => {
  const i = args.indexOf(`--${name}`);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
};
const read = (path: string | undefined): string => {
  if (path === undefined) throw new Error("a trace file is required");
  return readFileSync(path, "utf8");
};

/** One message as a line to read: what the file holds, no more. */
function shown(line: TraceLine): string {
  const { c, d, m, mark, lost, ...rest } = line;
  if (mark !== undefined) return `c${c} -- ${mark}`;
  if (lost !== undefined) return `c${c} ${d} stream given up: ${lost}`;
  return [`c${c} ${d} ${m}`, ...Object.entries(rest).map(([key, value]) => `${key}=${JSON.stringify(value)}`)].join(" ");
}

async function record(): Promise<void> {
  const protocol = flag("protocol");
  const [host, port] = (flag("to") ?? "").split(":");
  const out = flag("out");
  const listen = Number(flag("listen") ?? 0);
  const values = has("values");
  if ((protocol !== "postgres" && protocol !== "mysql") || !host || !port || out === undefined) throw new Error("record needs --protocol postgres|mysql, --to host:port and --out file");
  const recorder = new Recorder({ protocol: protocol as Protocol, values, source: "proxy" });
  const proxy = await startProxy({ target: { host, port: Number(port) }, port: listen, record: () => recorder.connection() });
  console.log(`listening on ${proxy.host}:${proxy.port}`);
  const input = createInterface({ input: process.stdin });
  await new Promise<void>((stop) => {
    process.once("SIGINT", () => stop());
    process.once("SIGTERM", () => stop());
    input.on("line", (line) => {
      if (line === "stop") return stop();
      try {
        recorder.mark(line);
        console.log("marked");
      } catch (error) {
        console.error((error as Error).message);
      }
    });
  });
  input.close();
  process.stdin.destroy();
  await proxy.close();
  writeFileSync(out, recorder.trace());
  console.log(`wrote ${parseTrace(recorder.trace()).lines.length} lines to ${out}`);
}

try {
  if (command === "record") await record();
  else if (command === "print") {
    const { header, lines } = parseTrace(read(args[0]));
    console.log(`${header.engine} ${header.server}, ${header.runtime}, ${header.source}; kept: ${header.kept.join(", ") || "nothing"}; masked: ${header.masked.join(", ")}`);
    for (const line of lines) console.log(shown(line));
  } else if (command === "compare") {
    const d = compare(read(args[0]), read(args[1]));
    if (d === undefined) console.log("no difference");
    else {
      const place = d.connection === undefined ? "header" : `connection ${d.connection}${d.direction === undefined ? "" : `, ${d.direction === ">" ? "client" : "server"} message ${d.index} (${d.message})`}`;
      console.log(`${place}: ${d.field}: ${JSON.stringify(d.a) ?? "nothing"} != ${JSON.stringify(d.b) ?? "nothing"}`);
      process.exitCode = 1;
    }
  } else if (command === "count") {
    const from = flag("from");
    const to = flag("to");
    console.log(JSON.stringify(count(read(args[0]), { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) })));
  } else throw new Error("the commands are record, print, compare and count");
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 2;
}
