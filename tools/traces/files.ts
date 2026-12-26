// What must hold of traces/ with no server (ADR 080): every server target has the traces of its
// scenarios and no other file, each is of that series, can be read and holds no password.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { PASSWORDS } from "../../conformance/trace-script.ts";
import { parseTrace, type Trace } from "../../src/verify/recorder/index.ts";
import { validate, type Json } from "../schema/validate.ts";
import { contractServers, directory, file, ROOT, scenariosOf, SERVERS, serverOf } from "./list.ts";

/** Every form in which a password that the setup writes could show in a trace. */
function forms(): readonly string[] {
  return Object.values(PASSWORDS).flatMap((password) => {
    const bytes = Buffer.from(password);
    return [password, bytes.toString("hex"), bytes.toString("base64").replace(/=+$/, "")];
  });
}

function entries(at: string): string[] {
  return existsSync(at) ? readdirSync(at).sort() : [];
}

/** One line for each thing that is wrong; empty when the folder is as it should be. */
export function faults(root = `${ROOT}traces`): string[] {
  const out: string[] = [];
  const contract = contractServers();
  const schema = JSON.parse(readFileSync(`${ROOT}spec/wire-trace.schema.json`, "utf8")) as Json;
  const secrets = forms();
  for (const engine of entries(root)) {
    if (engine === "README.md") continue;
    for (const series of entries(`${root}/${engine}`)) if (!SERVERS.some((s) => s.engine === engine && s.series === series)) out.push(`${engine}/${series}: no server target of targets.json has this series`);
  }
  for (const server of SERVERS) {
    const scenarios = scenariosOf(server, contract);
    for (const name of entries(directory(server, root))) if (!scenarios.some((s) => `${s.name}.trace` === name)) out.push(`${server.id} ${name}: no scenario of that name runs on this server`);
    for (const { name, versionless } of scenarios) {
      const wrong = (what: string): void => void out.push(`${server.id} ${name}: ${what}`);
      if (!existsSync(file(server, name, root))) {
        wrong("the repository has no trace");
        continue;
      }
      const text = readFileSync(file(server, name, root), "utf8");
      let trace: Trace;
      try {
        trace = parseTrace(text);
      } catch (error) {
        wrong((error as Error).message);
        continue;
      }
      const series = versionless ? trace.header.server === "unknown" : serverOf(server.engine, trace.header.server)?.id === server.id;
      if (trace.header.engine !== server.engine || !series) wrong(`header.server: ${trace.header.engine} ${trace.header.server} is not of series ${server.series}`);
      text
        .trimEnd()
        .split("\n")
        .forEach((line, i) => {
          if (validate(schema, JSON.parse(line) as Json).length > 0) wrong(`line ${i + 1} does not fit spec/wire-trace.schema.json`);
        });
      if (trace.lines.some((line) => line.lost !== undefined)) wrong("lost: the recorder gave a connection up");
      // A value may be kept as text or as hex.
      if (secrets.some((secret) => text.includes(secret))) wrong("a password of the setup is in it");
    }
  }
  return out;
}
