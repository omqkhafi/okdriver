// fault-observer.ts on Node: one statement per line in, its rows per line out.
import { createInterface } from "node:readline";
import { builtInMonitor } from "../../conformance/host.ts";

const monitor = await builtInMonitor(JSON.parse(process.argv[2]!));
for await (const line of createInterface({ input: process.stdin })) {
  const answer = await monitor.run(JSON.parse(line) as string).then(
    (rows) => ({ rows }),
    (error: unknown) => ({ error: String(error) }),
  );
  console.log(JSON.stringify(answer, (_, v) => (typeof v === "bigint" ? Number(v) : v)));
}
await monitor.close();
