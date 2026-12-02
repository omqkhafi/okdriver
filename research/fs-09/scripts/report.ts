// Builds the tables of the README from the committed result files. Usage: node report.ts > results/tables.md
// Tables sit between <!-- table:NAME --> markers so build-readme.ts can copy them into README.md.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { median } from './lib/stats.ts';
import { cmpPass, pairVerdict, type ImplRun } from './lib/rulelib.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const RT = ['node24', 'bun', 'workerd'];
const LABEL: Record<string, string> = { node24: 'Node 24', bun: 'Bun 1.4.5', workerd: 'workerd' };
const read = (f: string) => (fs.existsSync(path.join(root, 'results', f)) ? JSON.parse(fs.readFileSync(path.join(root, 'results', f), 'utf8')) : null);
const main: Record<string, any> = {}; const rep: Record<string, any> = {}; const alloc: Record<string, any> = {}; const planted: Record<string, any> = {};
for (const rt of RT) { main[rt] = read(`run.${rt}.json`); rep[rt] = read(`repeat.${rt}.json`); alloc[rt] = read(`alloc.${rt}.json`); planted[rt] = read(`planted.${rt}.json`); }
const verdict = read('verdict.json');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'rules.json'), 'utf8'));
const cellIds: string[] = rules.cells.map((c: { id: string }) => c.id);
const typeIds = cellIds.filter((c) => c.startsWith('T-'));
const fixture = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root, 'fixtures/pg19.json.gz'))).toString());

const out: string[] = [];
const table = (name: string, head: string[], rows: (string | number)[][]) => {
  out.push(`<!-- table:${name} -->`, `| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`), `<!-- /table:${name} -->`, '');
};
const g3 = (x: number | null | undefined) => (x === null || x === undefined || Number.isNaN(x) ? '-' : x >= 100 ? String(Math.round(x)) : x >= 10 ? x.toFixed(1) : x.toFixed(2));
const pc = (x: number | null | undefined) => (x === null || x === undefined ? '-' : (x * 100).toFixed(0));
const sgn = (x: number | null | undefined) => (x === null || x === undefined ? '-' : (x >= 0 ? '+' : '') + (x * 100).toFixed(0));
const impl = (run: any, cell: string, name: string) => run?.cells?.[cell]?.impls?.find((i: any) => i.name === name);
const med = (i: any) => (i?.A ? median(i.A) : NaN);

// ---- runtimes and probes
table('runtimes', ['runtime', 'build', 'engine', 'Function at module start', 'Function inside a request', 'timer'], RT.map((rt) => {
  const r = main[rt]; if (!r) return [LABEL[rt]!, 'no data', '', '', '', ''];
  return [LABEL[rt]!, r.version, r.v8 ? `V8 ${r.v8}` : rt === 'bun' ? 'JavaScriptCore' : 'V8 (workerd)', r.functionAtStart ? 'allowed' : 'refused', r.canGenerateInRequest ? 'allowed' : 'refused', 'performance.now()' + (rt === 'workerd' ? ', 1 ms steps' : '')];
}));
const probeKeys = main['node24'] ? Object.keys(main['node24'].probes) : [];
table('probes', ['probe', ...RT.map((r) => LABEL[r]!)], probeKeys.map((k) => [k, ...RT.map((rt) => main[rt]?.probes?.[k] ?? '-')]));
table('runtime-plan', ['runtime', 'plan known only at run time (int4 binary, text, bool binary)', 'AOT', 'interpreter', 'JIT built now', 'what a loader would pick'], RT.map((rt) => { const p = main[rt]?.runtimePlan; return p ? [LABEL[rt]!, `\`${p.key}\``, p.aot, p.interp, p.jit, p.resolved] : [LABEL[rt]!, '-', '-', '-', '-', '-']; }));

// ---- gate
table('gate', ['runtime', 'cells', 'candidates', 'equal to the server and timed', 'values checked', 'values wrong', 'mutated inputs compared with the interpreter', 'differ', 'crafted cases', 'crafted failed', 'plan vs server OIDs refused'], RT.map((rt) => {
  const r = main[rt]; if (!r) return [LABEL[rt]!, ...Array(10).fill('-')];
  const impls = Object.values(r.cells).flatMap((c: any) => c.impls);
  const ok = impls.filter((i: any) => i.status === 'ok').length;
  const sum = (k: string) => impls.reduce((a: number, i: any) => a + (i[k] ?? 0), 0);
  return [LABEL[rt]!, Object.keys(r.cells).length, impls.length, ok, sum('valuesChecked'), sum('valuesFailed'), sum('mutatedChecked'), sum('mutatedDiffer'), r.crafted.length, r.crafted.filter((c: any) => !c.ok).length, Object.values(r.cells).filter((c: any) => c.planVsServer).length];
}));
table('planted', ['fault', ...RT.map((r) => LABEL[r]!), 'what it is'], ['P1', 'P2', 'P3', 'P4'].map((id) => {
  const what: Record<string, string> = { P1: 'a generated or interpreted decoder that drops column c1', P2: 'int8 binary read through a 32-bit read', P3: 'an int4 plan on a column the server sends as int8', P4: 'an AOT module whose text differs from the generator output' };
  return [id, ...RT.map((rt) => { const g = (planted[rt]?.gate ?? []).filter((x: any) => x.id === id); return g.length ? `${g.filter((x: any) => x.caught).length}/${g.length} caught` : '-'; }), what[id]!];
}));
table('planted-timing', ['runtime', 'planted decoder', 'planted ns/row', 'honest decoder (same back end)', 'honest ns/row', 'gain it would claim if the gate were off'], RT.flatMap((rt) => (planted[rt]?.timing ?? []).map((t: any) => [LABEL[rt]!, t.name, g3(t.nsPerRow), t.honest, g3(t.honestNsPerRow), pc(t.claimedGain) + '%'])));

// ---- ns per row
table('ns-per-row', ['cell', 'runtime', 'interp text', 'jit text', 'aot text', 'interp binary', 'jit binary', 'aot binary'], cellIds.flatMap((c) => RT.map((rt) => [c, LABEL[rt]!, ...['interp-text', 'jit-text', 'aot-text', 'interp-binary', 'jit-binary', 'aot-binary'].map((n) => g3(med(impl(main[rt], c, n))))])));
// wire bytes
table('wire-bytes', ['cell', 'text bytes per row', 'binary bytes per row', 'binary / text'], cellIds.map((c) => {
  const f = fixture.cells[c]; const rows = fixture.meta.benchRows;
  const tb = (Buffer.from(f.text, 'base64').length - f.textBenchOffset) / rows, bb = (Buffer.from(f.binary, 'base64').length - f.binaryBenchOffset) / rows;
  return [c, g3(tb), g3(bb), (bb / tb).toFixed(2)];
}));

// ---- R1
const cls: Record<string, string> = { binary: 'binary', 'text-wins': 'text wins', none: 'no stand', 'no-data': 'no data' };
const vch: Record<string, string> = { X: 'B', Y: 'T', none: '~', unconfirmed: '?', contradicted: '!', 'n/a': 'n/a' };
const fmtCell = (p: any) => `${vch[p.verdict]} ${sgn(p.main?.gain)}/${sgn(p.repeat?.gain)}`;
if (verdict) {
  table('format-rule', ['type', 'runtime', 'interp', 'jit', 'aot', 'class on this runtime', 'binary offered'], typeIds.flatMap((c) => RT.map((rt, k) => {
    const v = verdict.R1[c]; const r = v.perRuntime[rt];
    const by = (b: string) => { const p = r.pairs.find((x: any) => x.backend === b); return p ? fmtCell(p) : '-'; };
    return [k === 0 ? c.replace('T-', '') : '', LABEL[rt]!, by('interp'), by('jit'), by('aot'), cls[r.cls]!, k === 0 ? (v.offerBinary ? '**yes**' : 'no') : ''];
  })));
  table('format-summary', ['binary offered (stands on every back end of every ship runtime)', 'text (everything else)'], [[verdict.offerBinary.map((c: string) => c.replace('T-', '')).join(', ') || 'none', typeIds.filter((c) => !verdict.offerBinary.includes(c)).map((c) => c.replace('T-', '')).join(', ')]]);
  table('control', ['control cell', 'pairs', 'pairs that stand (false positives)'], [[verdict.control.cell, verdict.control.pairs, verdict.control.standing]]);
  // mixed rows, report only
  const mixed = (c: string) => RT.flatMap((rt) => ['interp', 'jit', 'aot'].map((b) => {
    const t = med(impl(main[rt], c, `${b}-text`)), bi = med(impl(main[rt], c, `${b}-binary`)), t2 = med(impl(rep[rt], c, `${b}-text`)), b2 = med(impl(rep[rt], c, `${b}-binary`));
    return [c, LABEL[rt]!, b, g3(t), g3(bi), sgn(1 - bi / t), sgn(1 - b2 / t2)];
  }));
  table('mixed', ['cell', 'runtime', 'back end', 'text ns/row', 'binary ns/row', 'binary gain, main', 'binary gain, repeat'], [...mixed('M-4'), ...mixed('M-12')]);
  // R2
  const R2 = verdict.R2;
  table('backend-rule', ['runtime', 'strategy', 'back end', 'units lost (of 30)', 'class', 'beats interpreter (units)', 'generated code justified (24 of 30)', 'jit beats aot / aot beats jit / unconfirmed / contradicted / none'], RT.flatMap((rt) => ['roadmap', 'aot', 'interp'].map((s) => {
    const b = R2[rt]?.[s]; if (!b) return [LABEL[rt]!, s, '-', '-', '-', '-', '-', '-'];
    const j = b.jitVsAot;
    return [LABEL[rt]!, s === 'roadmap' ? 'roadmap: JIT where Function is allowed, AOT elsewhere' : s === 'aot' ? 'AOT everywhere' : 'interpreter everywhere', b.backend, b.losses, b.classification, s === 'interp' ? '-' : `${b.beatsInterp}/${b.units}`, b.codegenJustified === null ? '-' : b.codegenJustified ? 'yes' : 'no', `${j.jitWins} / ${j.aotWins} / ${j.unconfirmed} / ${j.contradicted} / ${j.none}`];
  })));
  table('backend-losses', ['runtime', 'strategy', 'unit', 'beaten by'], RT.flatMap((rt) => ['roadmap', 'aot'].flatMap((s) => (R2[rt]?.[s]?.lossUnits ?? []).map((u: any) => [LABEL[rt]!, `${s} (${u.backend})`, `${u.cell} ${u.variant}`, u.loses.join(', ')]))));
}

// ---- sensitivity readings (report only: the rule is the one in rules.json)
if (verdict) {
  const gi = (run: any, cell: string, name: string): ImplRun | undefined => run?.cells?.[cell]?.impls?.find((i: any) => i.name === name);
  // 1. binary against text if the noise floor and the repeat clause are dropped and only "at least 10 percent faster in both passes, on every back end of every runtime" is asked
  table('format-relaxed', ['type', 'binary gain, smallest over 3 runtimes x 3 back ends x 2 passes', 'largest (a negative value is text faster)', 'both passes at least +10% everywhere (floor and repeat clause ignored)', 'offered by the frozen rule'], typeIds.map((c) => {
    const gains: number[] = [];
    for (const rt of RT) for (const b of ['interp', 'jit', 'aot']) for (const run of [main[rt], rep[rt]]) { const x = med(gi(run, c, `${b}-binary`)), y = med(gi(run, c, `${b}-text`)); if (x && y) gains.push(1 - x / y); }
    const lo = Math.min(...gains), hi = Math.max(...gains);
    return [c.replace('T-', ''), sgn(lo), sgn(hi), lo >= 0.1 ? 'yes' : 'no', verdict.offerBinary.includes(c) ? 'yes' : 'no'];
  }));
  // 2. generated code against the interpreter, per cell: of the 6 units (3 runtimes x 2 variants), how many the roadmap back end of that runtime beats the interpreter in
  table('codegen-by-cell', ['cell', ...RT.map((r) => `${LABEL[r]} (units of 2 where ${r === 'workerd' ? 'AOT' : 'JIT'} beats interp)`), 'median interp / generated ratio over the 6 units'], cellIds.map((c) => {
    const ratios: number[] = [];
    const cols = RT.map((rt) => {
      let n = 0;
      for (const v of ['text', 'binary']) {
        const be = main[rt].canGenerateInRequest ? 'jit' : 'aot';
        const p = pairVerdict(gi(main[rt], c, `${be}-${v}`), gi(main[rt], c, `interp-${v}`), gi(rep[rt], c, `${be}-${v}`), gi(rep[rt], c, `interp-${v}`));
        if (p.verdict === 'X') n++;
        ratios.push(med(gi(main[rt], c, `interp-${v}`)) / med(gi(main[rt], c, `${be}-${v}`)));
      }
      return n;
    });
    return [c, ...cols, median(ratios).toFixed(2)];
  }));
}

// ---- third pass (report only, added after the rule was applied): 40 rounds on the types the rule left unconfirmed
const third: Record<string, any> = {}; for (const rt of RT) third[rt] = read(`third.${rt}.json`);
if (third['node24']) {
  const tcells = Object.keys(third['node24'].cells);
  table('third-pass', ['type', 'runtime', 'interp', 'jit', 'aot', 'class on the third pass alone'], tcells.flatMap((c) => RT.map((rt, k) => {
    const cs = ['interp', 'jit', 'aot'].map((b) => { const x = impl(third[rt], c, `${b}-binary`), y = impl(third[rt], c, `${b}-text`); const r = x && y ? cmpPass(x, y) : null; return r ? { v: r.xWins ? 'B' : r.yWins ? 'T' : '~', g: r.gain } : null; });
    const cl = cs.every((x) => x?.v === 'B') ? 'binary' : cs.every((x) => x?.v === 'T') ? 'text wins' : 'no stand';
    return [k === 0 ? c.replace('T-', '') : '', LABEL[rt]!, ...cs.map((x) => (x ? `${x.v} ${sgn(x.g)}` : '-')), cl];
  })));
}
// ratios
const ratio = (rt: string, num: string, den: string) => {
  const xs: number[] = [];
  for (const c of cellIds) for (const v of ['text', 'binary']) { const a = med(impl(main[rt], c, `${num}-${v}`)), b = med(impl(main[rt], c, `${den}-${v}`)); if (a && b) xs.push(a / b); }
  return xs.length ? `${median(xs).toFixed(2)} (${Math.min(...xs).toFixed(2)} to ${Math.max(...xs).toFixed(2)})` : '-';
};
table('backend-ratio', ['runtime', 'interp / jit', 'interp / aot', 'jit / aot'], RT.map((rt) => [LABEL[rt]!, ratio(rt, 'interp', 'jit'), ratio(rt, 'interp', 'aot'), ratio(rt, 'jit', 'aot')]));

// ---- noise
const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]!; };
table('noise', ['runtime', 'candidates', 'null gap median', 'null gap p95', 'null gap max', 'main vs repeat shift of a median: median', 'p95', 'max'], RT.map((rt) => {
  const gaps: number[] = [], shifts: number[] = [];
  for (const c of cellIds) for (const i of main[rt]?.cells?.[c]?.impls ?? []) { if (i.status !== 'ok') continue; gaps.push(i.nullGap); const j = impl(rep[rt], c, i.name); if (j?.A) { const a = med(i), b = med(j); shifts.push(Math.abs(a - b) / ((a + b) / 2)); } }
  return gaps.length ? [LABEL[rt]!, gaps.length, pc(median(gaps)) + '%', pc(pct(gaps, 0.95)) + '%', pc(Math.max(...gaps)) + '%', shifts.length ? pc(median(shifts)) + '%' : '-', shifts.length ? pc(pct(shifts, 0.95)) + '%' : '-', shifts.length ? pc(Math.max(...shifts)) + '%' : '-'] : [LABEL[rt]!, '-', '-', '-', '-', '-', '-', '-'];
}));
table('timer-ratio', ['runtime', 'in-runtime time over driver wall time: median', 'lowest'], RT.map((rt) => { const xs = cellIds.flatMap((c) => (main[rt]?.cells?.[c]?.impls ?? []).filter((i: any) => i.status === 'ok').map((i: any) => i.timerRatio)); return xs.length ? [LABEL[rt]!, median(xs).toFixed(2), Math.min(...xs).toFixed(2)] : [LABEL[rt]!, '-', '-']; }));

// ---- allocations
const A = (rt: string, pass: string, c: string, n: string) => alloc[rt]?.passes?.[pass]?.rows?.[c]?.[n]?.bytesPerRow;
const passOf = (rt: string) => (rt === 'node24' ? 'exact' : rt === 'bun' ? 'eden' : 'log');
table('alloc', ['cell', 'runtime', 'interp text', 'jit text', 'aot text', 'interp binary', 'jit binary', 'aot binary'], cellIds.flatMap((c) => RT.map((rt) => [c, LABEL[rt]!, ...['interp-text', 'jit-text', 'aot-text', 'interp-binary', 'jit-binary', 'aot-binary'].map((n) => g3(A(rt, passOf(rt), c, n)))])));
table('alloc-instruments', ['runtime', 'instrument', 'object', 'bytes per object by the instrument', 'bytes per object when kept (the engine\'s own accounting)', 'note'], RT.flatMap((rt) => Object.entries(alloc[rt]?.passes ?? {}).flatMap(([pass, p]: [string, any]) => (p.checks as any[]).filter((c) => c.instrumentBytesPerObject !== undefined).map((c) => [LABEL[rt]!, pass === 'exact' ? 'heapUsed delta, no scavenge' : pass === 'log' ? 'V8 --trace-gc arithmetic' : 'JSC eden collections x calibrated bytes', c.kind, g3(c.instrumentBytesPerObject), g3(c.keptBytesPerObject), c.note || '']))));
table('alloc-methods', ['runtime', 'candidates where the two Node methods agree: median ratio log / exact', 'range'], [(() => {
  const e = alloc['node24']?.passes?.exact?.rows, l = alloc['node24']?.passes?.log?.rows; if (!e || !l) return ['Node 24', '-', '-'];
  const xs: number[] = []; for (const c of Object.keys(e)) for (const n of Object.keys(e[c])) { const a = e[c][n].bytesPerRow, b = l[c]?.[n]?.bytesPerRow; if (a && b) xs.push(b / a); }
  return ['Node 24', median(xs).toFixed(3), `${Math.min(...xs).toFixed(3)} to ${Math.max(...xs).toFixed(3)}`];
})()]);

// ---- one-time costs
table('one-time', ['runtime', 'plan', 'source bytes', 'generate source (µs)', 'interp: build / first call / calls 2 to 10 (µs)', 'JIT: Function + make / first call / calls 2 to 10 (µs)', 'steady interp call (µs)'], RT.flatMap((rt) => (main[rt]?.oneTime ?? []).map((o: any) => {
  const z = (v: number) => (rt === 'workerd' && v === 0 ? 'n/m' : g3(v));
  const f = (x: any) => (x && typeof x === 'object' ? `${z(x.buildUs)} / ${z(x.firstCallUs)} / ${z(x.calls2to10MeanUs)}` : x ?? '-');
  return [LABEL[rt]!, `${o.cell} ${o.variant}`, o.sourceBytes, z(o.genSourceUs), f(o.interp), f(o.jit), g3(o.steadyInterpUs)];
})));
const aotSizes = read('aot-sources.json') as { cell: string; variant: string; sourceBytes: number }[] | null;
if (aotSizes) table('aot-size', ['cell', 'text plan: source bytes', 'binary plan: source bytes'], cellIds.map((c) => [c, aotSizes.find((a) => a.cell === c && a.variant === 'text')?.sourceBytes ?? '-', aotSizes.find((a) => a.cell === c && a.variant === 'binary')?.sourceBytes ?? '-']));
console.log(out.join('\n'));
