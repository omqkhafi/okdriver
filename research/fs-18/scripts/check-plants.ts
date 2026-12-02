// Did the fuzzer catch each planted fault, by name? Reads results/plants/*.json and, as the negative control, the results of the
// correct interpolator in the same cells. Exits 1 if a plant was missed. Usage: bun scripts/check-plants.ts
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, RULES, RULES_SHA, SERVERS, readJson, writeJson } from './lib.ts';

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
const where: Record<string, (c: any) => boolean> = {
  'backslash-under-no-backslash-escapes': (c) => String(c.mode).includes('NO_BACKSLASH_ESCAPES'),
  'addslashes-under-gbk': (c) => c.charset === 'gbk',
  'no-ansi-quotes': (c) => String(c.mode).includes('ANSI_QUOTES'),
};
const lines: any[] = [];
let missed = 0;
for (const plant of Object.keys(where)) {
  for (const sv of SERVERS) {
    const rel = `results/plants/${plant}-${sv.id}.json`;
    if (!existsSync(join(ROOT, rel))) { lines.push({ plant, server: sv.id, status: 'NOT RUN' }); missed++; continue; }
    const p = readJson(rel), ctl = readJson(`results/fuzz/${sv.id}.json`);
    const target = where[plant]!;
    const cells = p.strategies.escape.cells as any[];
    const inTarget = cells.filter(target).reduce((a, c) => a + sum(c.structural), 0);
    const elsewhere = cells.filter((c) => !target(c)).reduce((a, c) => a + sum(c.structural), 0);
    const control = (ctl.strategies.escape.cells as any[]).reduce((a, c) => a + sum(c.structural), 0);
    const classes = cells.filter(target).reduce((a: Record<string, number>, c) => { for (const [k, v] of Object.entries<number>(c.structural)) a[k] = (a[k] ?? 0) + v; return a; }, {});
    const first = cells.filter(target).flatMap((c) => c.samples.filter((s: any) => s.class !== 'value_mismatch').map((s: any) => ({ cell: `${c.mode}/${c.charset}`, class: s.class, template: s.template }))).slice(0, 2);
    const caught = inTarget > 0 && p.rulesSha256 === RULES_SHA;
    if (!caught) missed++;
    lines.push({ plant, server: sv.id, status: caught ? 'CAUGHT' : 'MISSED', structuralBreaksInTargetCells: inTarget, classes, structuralBreaksElsewhere: elsewhere, correctInterpolatorBreaksInAllCells: control, first });
  }
}
for (const sv of SERVERS) {
  const plant = 'stale-mode-after-hidden-mutation';
  const rel = `results/plants/${plant}-${sv.id}.json`;
  if (!existsSync(join(ROOT, rel))) { lines.push({ plant, server: sv.id, status: 'NOT RUN' }); missed++; continue; }
  const p = readJson(rel);
  const n = p.trackers.naive, poll = p.trackers.poll;
  const pctNaive = (100 * n.equalFull) / n.sequences, pctPoll = (100 * poll.equalFull) / poll.sequences;
  const probeBreaks = sum(p.probes.naive.escape.structural);
  const caught = pctNaive < RULES.gates.trackedEqualsActualMinPercent && probeBreaks > 0 && pctPoll === 100;
  if (!caught) missed++;
  lines.push({ plant, server: sv.id, status: caught ? 'CAUGHT' : 'MISSED', sequences: n.sequences, trackedEqualsActualPercent: Number(pctNaive.toFixed(2)), pollPercent: pctPoll, probeBreaksWithStaleState: probeBreaks, divergedByOp: n.divergedByOp });
}
for (const l of lines) {
  if (l.plant === 'stale-mode-after-hidden-mutation') console.log(`${l.status} plant:${l.plant} on ${l.server}: tracked=actual in ${l.trackedEqualsActualPercent}% of ${l.sequences} sequences, ${l.probeBreaksWithStaleState} structural breaks from probes with the stale state (poll tracker ${l.pollPercent}%)`);
  else console.log(`${l.status} plant:${l.plant} on ${l.server}: ${l.structuralBreaksInTargetCells} structural breaks in the target cells (${JSON.stringify(l.classes)}), ${l.structuralBreaksElsewhere} elsewhere; correct interpolator: ${l.correctInterpolatorBreaksInAllCells} in all cells`);
}
writeJson('results/plants/summary.json', { rulesSha256: RULES_SHA, checks: lines });
if (missed) { console.error(`${missed} plant check(s) missed or not run`); process.exit(1); }
