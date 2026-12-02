// Planted faults on one runtime: the gate must reject each; the planted decoders are then timed anyway to show what a rule without the gate would claim.
// Usage: node planted.ts <node24|bun|workerd>   Writes results/planted.<runtime>.json
import fs from 'node:fs';
import path from 'node:path';
import { fixtureJson, root, start, type Rt } from './lib/runtimes.ts';

const rt = process.argv[2] as Rt;
const srv = await start(rt);
try {
  await srv.call('/load', fixtureJson().json);
  const out = await srv.call<{ gate: { id: string; name: string; caught: boolean; how: string }[]; timing: unknown[] }>('/planted', { cell: 'M-4', rounds: 9 });
  const file = path.join(root, 'results', `planted.${rt}.json`);
  fs.writeFileSync(file, JSON.stringify({ runtime: rt, ...out }));
  for (const g of out.gate) console.log(rt, g.id, g.name, g.caught ? 'CAUGHT' : 'MISSED', '-', g.how.slice(0, 110));
  if (out.gate.some((g) => !g.caught)) process.exitCode = 1;
} finally { srv.stop(); }
process.exit(process.exitCode ?? 0);
