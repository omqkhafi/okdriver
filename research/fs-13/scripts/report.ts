// Markdown tables built only from the committed result files. scripts/build-readme.ts pastes them into README.md between markers.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { median } from './lib/verdict.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string): any => JSON.parse(readFileSync(join(root, p), 'utf8'));
const has = (p: string): boolean => existsSync(join(root, p));
const RT = ['node', 'bun', 'workerd'];
const f1 = (x: number): string => x.toFixed(1);
const f2 = (x: number): string => x.toFixed(2);
const pct = (x: number): string => `${x >= 1 ? '+' : ''}${((x - 1) * 100).toFixed(0)}%`;
const table = (head: string[], rows: (string | number)[][]): string => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const epochMin = (f: any, cell: string, core: string): number[] => f.samples[cell][core].map((r: number[]) => Math.min(...r));

export const tables: Record<string, () => string> = {
  streams: () => {
    const c = read('results/streams.json');
    return table(['cell', 'stream', 'chunks', 'messages', 'bytes', 'DataRow', 'other messages'], c.cells.map((x: any) => [x.id, x.stream, x.chunking === '16k' ? `${x.chunks} x 16,384 B` : `${x.chunks}, 1 to 127 B`, x.messages, x.bytes, `${(100 * x.counts.DataRow / x.messages).toFixed(1)}%`, Object.entries(x.counts).filter(([k]) => k !== 'DataRow').map(([k, v]) => `${k} ${v}`).join(', ')]));
  },
  corpus: () => {
    const c = read('results/conformance-node.json');
    return table(['case', 'bytes', 'messages', 'events', 'expected error'], c.corpus.map((x: any) => [x.name, x.bytes, x.messages, x.events, x.expectedError ?? '']));
  },
  coverage: () => {
    const c = read('results/conformance-node.json');
    const cov = c.results[0].classCovered;
    return table(['boundary class', 'single splits made here'], c.requiredClasses.map((k: string) => [k, cov[k] ?? 0]));
  },
  conformance: () => {
    const rows: (string | number)[][] = [];
    for (const rt of RT) {
      if (!has(`results/conformance-${rt}.json`)) continue;
      const c = read(`results/conformance-${rt}.json`);
      for (const r of c.results.filter((x: any) => x.kind !== 'plant')) rows.push([rt, r.core, r.total.runs, r.total.mismatches, r.signature === r.oracleSignature ? 'equal' : 'DIFFERENT']);
    }
    return table(['runtime', 'core', 'runs', 'mismatches', 'event digest vs oracle'], rows);
  },
  modes: () => {
    const c = read('results/conformance-node.json');
    const m = c.results[0].modes;
    return table(['mode', 'what is fed', 'runs per core'], [
      ['whole', 'the whole stream as one chunk', m.whole.runs], ['single-split', 'two chunks, every split offset (large frames: a stride and every offset within 7 bytes of a frame start)', m['single-split'].runs],
      ['bytewise', 'one byte per chunk (cases up to 20,000 bytes)', m.bytewise.runs], ['pairs', 'three chunks, every pair of offsets (the 159-byte case)', m.pairs.runs], ['random', 'seeded chunkings with chunks of 0 to 64 bytes (0 to 9,000 for the large-frame case), empty chunks included', m.random.runs]]);
  },
  plants: () => {
    const rows: (string | number)[][] = [];
    const ids = new Set<string>();
    for (const rt of RT) if (has(`results/conformance-${rt}.json`)) for (const r of read(`results/conformance-${rt}.json`).results.filter((x: any) => x.kind === 'plant')) ids.add(r.core);
    for (const id of ids) {
      const cells = RT.map((rt) => {
        if (!has(`results/conformance-${rt}.json`)) return '-';
        const r = read(`results/conformance-${rt}.json`).results.find((x: any) => x.core === id);
        return r ? `${r.total.mismatches}${r.modes.whole.mismatches ? '' : ' (whole: 0)'}` : '-';
      });
      const node = read('results/conformance-node.json').results.find((x: any) => x.core === id);
      const caught = Object.entries(node.classCaught as Record<string, { runs: number; mismatches: number }>).filter(([, v]) => v.mismatches > 0).map(([k]) => k);
      const all = Object.keys(node.classCaught);
      rows.push([id.replace('plant:', ''), ...cells, node.total.mismatches === 0 ? 'none (events are right)' : caught.length === all.length ? 'every class' : caught.join(', ')]);
    }
    return table(['planted core', 'node mismatches', 'bun', 'workerd', 'split classes where a mismatch showed (node)'], rows);
  },
  determinism: () => {
    const d = read('results/determinism.json');
    return table(['check', 'result'], [
      ['outputs regenerated', d.outputs], ['environments', d.configs.join('; ')], ['every output byte-identical to the committed file in every environment, and between two runs in one process', d.allEqual ? 'yes' : 'NO'],
      ['planted nondeterministic generator: distinct hashes in three runs', d.planted.distinctHashesInThreeRuns], ['planted generator caught', d.planted.caught && d.planted.acrossProcesses ? 'yes' : 'NO']]);
  },
  sizes: () => {
    const s = read('results/sizes.json');
    const hand = s.rows.find((r: any) => r.core === 'hand');
    return table(['core', 'source bytes', 'lines', 'gzip', 'minified bytes', 'minified gzip', 'minified vs hand'], s.rows.map((r: any) => [r.core, r.sourceBytes, r.sourceLines, r.sourceGzip, r.minBytes, r.minGzip, r.core === 'hand' ? '1.00' : f2(r.minBytes / hand.minBytes)]));
  },
  timing: () => {
    const out: string[] = [];
    const v = read('results/verdict.json');
    for (const rt of RT) {
      if (!has(`results/bench-${rt}.json`)) continue;
      const f = read(`results/bench-${rt}.json`);
      const rv = v.runtimes.find((x: any) => x.runtime === rt);
      const levels = ['s0-generic', 's1-switch', 's2-no-alloc', 's3-fixed-width'];
      const rows = rv.cells.map((c: any) => {
        const h = epochMin(f, c.cell, 'hand');
        return [c.cell, f1(median(h)), `${f2(Math.min(...c.nullRatios))} to ${f2(Math.max(...c.nullRatios))}`, `+-${(c.band * 100).toFixed(0)}%`, ...levels.map((l) => { const x = c.cores[l]; return `${f2(x.median)}${x.withinNoise ? (x.faster ? ' F' : ' w') : ' OUT'}`; }), c.resolved ? 'yes' : 'NO'];
      });
      out.push(`**${rt}** (${f.runtime.version}); ns per message of the hand-written core, null ratios, band, then median ratio to hand per level (w = within noise, F = faster than the band, OUT = slower than the band)\n\n` + table(['cell', 'hand ns/msg', 'null (hand-null / hand)', 'band', ...levels, 'resolved'], rows));
    }
    return out.join('\n\n');
  },
  plantsTiming: () => {
    const v = read('results/verdict.json');
    const rows: (string | number)[][] = [];
    for (const rt of RT) {
      const rv = v.runtimes.find((x: any) => x.runtime === rt);
      if (!rv) continue;
      for (const c of rv.cells) rows.push([rt, c.cell, `+-${(c.band * 100).toFixed(0)}%`, ...['plant:redo-quarter-s1', 'plant:redo-all-s1', 'plant:shadow-s1'].map((k) => { const x = c.cores[k]; return `${f2(x.median)}${x.detected ? ' seen' : ' not seen'}`; })]);
    }
    return table(['runtime', 'cell', 'band', 'redo-quarter (+25% decode)', 'redo-all (decode twice)', 'shadow (everything twice, gates the cell)'], rows);
  },
  steps: () => {
    const out: string[] = [];
    const levels = ['hand', 's0-generic', 's1-switch', 's2-no-alloc', 's3-fixed-width'];
    const rows: (string | number)[][] = [];
    for (const rt of RT) {
      if (!has(`results/bench-${rt}.json`)) continue;
      const f = read(`results/bench-${rt}.json`);
      for (const c of f.cells.map((x: any) => x.id)) {
        const med = levels.map((l) => median(epochMin(f, c, l)));
        rows.push([rt, c, ...med.map((m) => f1(m)), `${f2(med[2]! / med[1]!)}`, `${f2(med[3]! / med[2]!)}`, `${f2(med[4]! / med[3]!)}`]);
      }
    }
    out.push(table(['runtime', 'cell', 'hand', 's0', 's1', 's2', 's3', 's1 / s0 (switch)', 's2 / s1 (no allocation)', 's3 / s2 (fixed width)'], rows));
    return out.join('\n');
  },
  alloc: () => {
    const f = read('results/alloc-node.json');
    const cores = ['hand', 'hand-null', 's0-generic', 's1-switch', 's2-no-alloc', 's3-fixed-width', 'plant:alloc-s1', 'plant:shadow-s1'];
    const cells = Object.keys(f.alloc);
    const rows = cells.map((c) => [c, ...cores.map((k) => { const a = f.alloc[c][k]; return a ? f1(a.bytesPerMessage) : '-'; })]);
    const ratios = cells.map((c) => [c, ...cores.slice(2).map((k) => f2(f.alloc[c][k].bytesPerMessage / f.alloc[c].hand.bytesPerMessage))]);
    return table(['cell (node 24, bytes per message)', ...cores], rows) + '\n\nAs a ratio to `hand` (the allocation rule: at most 1 + band, band 0.05 at least):\n\n' + table(['cell', ...cores.slice(2)], ratios);
  },
  api: () => {
    const rows: (string | number)[][] = [];
    const key = (a: any): string => [a.subarray, a.dataView, a.uint8Array, a.decode].map((x: number) => x.toFixed(4)).join(',');
    const sets: Record<string, Set<string>> = {};
    for (const rt of RT) {
      if (!has(`results/bench-${rt}.json`)) continue;
      const f = read(`results/bench-${rt}.json`);
      for (const c of f.cells.map((x: any) => x.id)) for (const k of ['hand', 's0-generic', 's1-switch', 's2-no-alloc', 's3-fixed-width']) {
        const a = f.api[c][k];
        (sets[`${c}/${k}`] ??= new Set()).add(key(a));
        if (rt === 'node') rows.push([c, k, f2(a.subarray), f2(a.dataView), f2(a.uint8Array), f2(a.decode)]);
      }
    }
    const same = Object.values(sets).every((x) => x.size === 1);
    return table(['cell (node)', 'core', 'subarray / msg', 'new DataView / msg', 'new Uint8Array / msg', 'TextDecoder.decode / msg'], rows) + `\n\nThe same counts on bun and workerd: ${same ? 'yes, identical in all 20 rows' : 'NO, they differ (see the result files)'}.`;
  },
  firstPass: () => {
    const rows: (string | number)[][] = [];
    for (const rt of RT) {
      if (!has(`results/bench-${rt}.json`)) continue;
      const f = read(`results/bench-${rt}.json`);
      rows.push([rt, ...['hand', 's0-generic', 's1-switch', 's2-no-alloc', 's3-fixed-width'].map((k) => f1(median(f.firstPass[k])))]);
    }
    return table(['runtime', 'hand', 's0', 's1', 's2', 's3'], rows);
  },
  wall: () => {
    const rows: (string | number)[][] = [];
    for (const rt of RT) {
      if (!has(`results/bench-${rt}.json`)) continue;
      const f = read(`results/bench-${rt}.json`);
      const all: number[] = [];
      for (const c of Object.values(f.wall) as any[]) for (const k of Object.keys(c)) for (const e of c[k]) all.push(...e);
      rows.push([rt, f.params.ms, f1(median(all)), f1(Math.min(...all)), f1(Math.max(...all))]);
    }
    return table(['runtime', 'requested sample ms', 'median outside wall ms of a sample call', 'min', 'max'], rows);
  },
  verdict: () => {
    const v = read('results/verdict.json');
    const rows = Object.entries(v.levels).map(([l, x]: [string, any]) => [l, x.correct ? 'right' : 'WRONG', x.timing.node, x.timing.bun, x.timing.workerd, x.allocation, x.adopted ? 'yes' : 'no']);
    return table(['level', 'events', 'time: node', 'bun', 'workerd', 'allocation: node', 'adopted by the frozen rule'], rows) + `\n\nSummary line of \`apply-rules.ts\`: ${v.summary}.`;
  },
  verdictV1: () => {
    const v = read('results/verdict-v1.json');
    const rows = Object.entries(v.levels).map(([l, x]: [string, any]) => [l, x.timing.node, x.timing.bun, x.timing.workerd, x.allocation]);
    return table(['level (rules v1 as frozen, same timing files)', 'time: node', 'bun', 'workerd', 'allocation: node (the v1 plant was insensitive)'], rows);
  },
  nodePostHoc: () => {
    const v = read('results/verdict.json');
    const rv = v.runtimes.find((x: any) => x.runtime === 'node');
    const lv = ['s0-generic', 's1-switch', 's2-no-alloc', 's3-fixed-width'];
    return table(['node cell', 'null ratios (min to max)', 'band', ...lv.map((l) => `${l} median ratio`)], rv.cells.map((c: any) => [c.cell, `${f2(Math.min(...c.nullRatios))} to ${f2(Math.max(...c.nullRatios))}`, `+-${(c.band * 100).toFixed(0)}%`, ...lv.map((l) => `${f2(c.cores[l].median)} (${c.cores[l].median <= 1 + c.band ? 'inside' : 'outside'} the band)`)]));
  },
  toy: () => {
    const t = read('results/toy/summary.json');
    return table(['scenario', 'expected', 'got', 'band (node, widest cell)', 'ok'], t.rows.map((r: any) => [r.scenario, r.expected ?? 'none', r.got ?? 'none', r.maxBandNode === null ? '-' : `+-${(r.maxBandNode * 100).toFixed(0)}%`, r.ok ? 'yes' : 'NO']));
  },
};
