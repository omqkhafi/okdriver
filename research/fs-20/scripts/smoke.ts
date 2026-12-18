// Unrecorded development runs (never part of the results): bun scripts/smoke.ts <target> <scheme> [mode] [reps] [ops] [fallback] [rt]
import { bringUp, bringUpDirect } from './poolers.ts';
import { prepareCell, runCell, type CellSpec } from './cell.ts';
const [target = 'direct', scheme = 'N0', mode = 'wrong', reps = '2', ops = '300', fb = '0', rt = '0'] = process.argv.slice(2);
const h = target === 'direct' ? await bringUpDirect() : await bringUp(target);
try {
  await prepareCell(h);
  const spec: CellSpec = { name: 'smoke', mode: mode as any, scheme: scheme as any, fallback: fb === '1', maxStmts: null, maxBytes: null, reps: Number(reps), opsPerClient: Number(ops), rt: rt === '1' };
  await runCell(h, spec, (r) => console.log(JSON.stringify({ ...r, samples: r.samples.slice(0, 2) })));
} finally { await h.down(); }
