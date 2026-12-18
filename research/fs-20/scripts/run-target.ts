// Runs everything the protocol lists for one target: the cells, then the transaction, decode, bound and Close runs. Every recorded row carries the rules hash (first 12 hex)
// and its own start time; the freeze is checked before every cell and every auxiliary run. bun scripts/run-target.ts <target>
import { appendFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { checkFreeze } from './freeze.ts';
import { bringUp, bringUpDirect, sh, PGC } from './poolers.ts';
import { prepareCell, runCell, type CellSpec } from './cell.ts';
import { runTxn } from './txn.ts';
import { runDecode } from './decode.ts';
import { runBound, runCloseRt } from './bound.ts';
import { RESULTS } from './lib/paths.ts';

const target = process.argv[2]; if (!target) throw new Error('usage: bun scripts/run-target.ts <target>');
const only = process.argv[3]; // optional: "cells", "aux" or "cells:NAME,NAME" (resume after a crash: those cells only)
const pick = only?.startsWith('cells:') ? new Set(only.slice(6).split(',')) : null;
const protocol = JSON.parse(readFileSync(new URL('../protocol.json', import.meta.url), 'utf8'));
if (!protocol.targets.includes(target)) throw new Error(`target ${target} is not in the protocol`);
mkdirSync(RESULTS + 'runs', { recursive: true });
const runs = `${RESULTS}runs/${target}.jsonl`, aux = `${RESULTS}runs/${target}.aux.jsonl`;
const frozen = checkFreeze();
const h = target === 'direct' ? await bringUpDirect() : await bringUp(target);
try {
  const pgVersion = sh(`docker exec ${PGC} psql -U fs20 -d fs20 -tAc "select version()"`).trim();
  const pgImage = sh(`docker inspect --format '{{.Image}}' ${PGC}`).trim();
  appendFileSync(aux, JSON.stringify({ kind: 'meta', target, start: Date.now(), freeze: frozen.rulesSha256.slice(0, 12), pgVersion, pgImage }) + '\n');
  const compact = (o: any): any => { if (o && typeof o === 'object' && !Array.isArray(o)) { const r: any = {}; for (const [k, v] of Object.entries(o)) { const c = compact(v); if (c !== 0 && c !== undefined && !(c && typeof c === 'object' && !Array.isArray(c) && !Object.keys(c).length) && !(Array.isArray(c) && !c.length)) r[k] = c; } return r; } return o; };
  if (only !== 'aux') for (const c of protocol.cells) {
    if (pick && !pick.has(c.name)) continue;
    checkFreeze();
    const spec: CellSpec = { ...c };
    await prepareCell(h);
    await runCell(h, spec, (r) => {
      const fr = checkFreeze();
      appendFileSync(runs, JSON.stringify(compact({ kind: 'rep', target, cell: c.name, rep: r.rep, start: r.start, end: r.end, freeze: fr.rulesSha256.slice(0, 12), counts: r.counts, rowsLost: r.rowsLost, ackedButPresent: r.ackedButPresent, targetedButPresent: r.targetedButPresent,
        samples: r.samples.slice(0, 3), workerErrors: r.workerErrors, rt: r.rt, rtCheck: r.rtCheck })) + '\n');
    });
    console.log(`${target} ${c.name} done`);
  }
  if (only !== 'cells' && !pick) {
    checkFreeze(); await runTxn(h, aux); console.log(`${target} txn done`);
    checkFreeze(); await runDecode(h, aux); console.log(`${target} decode done`);
    for (const b of protocol.aux.bound) { checkFreeze(); await runBound(h, b.shapes, b.cap, aux); console.log(`${target} bound ${b.shapes} ${b.cap} done`); }
    checkFreeze(); await runCloseRt(h, aux); console.log(`${target} close-rt done`);
  }
  appendFileSync(aux, JSON.stringify({ kind: 'end', target, end: Date.now() }) + '\n');
} finally { await h.down(); }
void existsSync;
