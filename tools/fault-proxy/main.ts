// The proxy by hand: `bun tools/fault-proxy/main.ts --to 127.0.0.1:5432 [--listen 6543]
// [--protocol postgres|mysql] [--plan '<json>']`. It prints positions, message types and lengths only.
import { startProxy } from "./proxy.ts";
import type { Protocol } from "../../src/verify/recorder/framing.ts";
import type { Plan } from "./plan.ts";

const flag = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : process.argv[i + 1];
};
const [host, port] = (flag("to") ?? "").split(":");
if (host === undefined || port === undefined) throw new Error("--to host:port is required");
const protocol = flag("protocol") as Protocol | undefined;
const plan = flag("plan") === undefined ? undefined : (JSON.parse(flag("plan")!) as Plan);
const proxy = await startProxy({
  target: { host, port: Number(port) },
  port: Number(flag("listen") ?? 0),
  ...(protocol === undefined ? {} : { protocol }),
  ...(plan === undefined ? {} : { plan }),
  onMessage: (connection, direction, index, m) => console.log(`${connection} ${direction} ${index} ${m.type} ${m.length}`),
});
console.log(`listening on ${proxy.host}:${proxy.port}`);
