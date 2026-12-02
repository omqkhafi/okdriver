// The frozen rule on invented numbers, before any measured run. Each case flips one clause and says what the rule must answer. Prints one line per case and exits 1 if any fails.
import { cmpPass, classify, pairVerdict, ruleBackend, ruleFormat, type ImplRun, type RunFile } from './lib/rulelib.ts';

/** An implementation whose series-A median is `med` and whose series B (the null twin) differs by the null gap `gap`. */
const impl = (name: string, med: number, gap = 0.01, status = 'ok'): ImplRun => {
  const [backend, variant] = name.split('-') as [string, string];
  const b = (med * (2 + gap)) / (2 - gap);
  return { name, backend, variant, status, A: Array.from({ length: 15 }, (_, i) => med * (1 + ((i % 3) - 1) * 0.001)), B: Array.from({ length: 15 }, (_, i) => b * (1 + ((i % 3) - 1) * 0.001)) };
};
const run = (runtime: string, cells: Record<string, ImplRun[]>, canGenerateInRequest = true): RunFile => ({ runtime, canGenerateInRequest, cells: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, { impls: v }])) });
const cases: { name: string; got: () => unknown; want: unknown }[] = [];
const T = (name: string, got: () => unknown, want: unknown) => cases.push({ name, got, want });

// ---- the pair rule
T('50% faster in both passes -> X', () => pairVerdict(impl('a-x', 50), impl('a-y', 100), impl('a-x', 52), impl('a-y', 100)).verdict, 'X');
T('9.9% in both passes is below the 10% minimum -> none', () => pairVerdict(impl('a-x', 90.1), impl('a-y', 100), impl('a-x', 90.1), impl('a-y', 100)).verdict, 'none');
T('exactly 10% in both passes clears the minimum -> X', () => pairVerdict(impl('a-x', 90), impl('a-y', 100), impl('a-x', 90), impl('a-y', 100)).verdict, 'X');
T('12% but null gaps of 7.5% (floor 15%) -> none', () => pairVerdict(impl('a-x', 88, 0.075), impl('a-y', 100, 0.075), impl('a-x', 88, 0.075), impl('a-y', 100, 0.075)).verdict, 'none');
T('floor is 2x the larger null gap of the two, not the smaller', () => pairVerdict(impl('a-x', 80, 0.01), impl('a-y', 100, 0.12), impl('a-x', 80, 0.01), impl('a-y', 100, 0.12)).verdict, 'none');
T('floor never below 5%: 6% gain with 0 gap is still under the 10% minimum -> none', () => cmpPass(impl('a-x', 94, 0), impl('a-y', 100, 0))!.xWins, false);
T('wins in the main pass only -> unconfirmed', () => pairVerdict(impl('a-x', 60), impl('a-y', 100), impl('a-x', 98), impl('a-y', 100)).verdict, 'unconfirmed');
T('wins in the repeat pass only -> unconfirmed', () => pairVerdict(impl('a-x', 98), impl('a-y', 100), impl('a-x', 60), impl('a-y', 100)).verdict, 'unconfirmed');
T('X wins in main, Y wins in repeat -> contradicted', () => pairVerdict(impl('a-x', 60), impl('a-y', 100), impl('a-x', 100), impl('a-y', 60)).verdict, 'contradicted');
T('Y clearly faster in both passes -> Y', () => pairVerdict(impl('a-x', 100), impl('a-y', 50), impl('a-x', 100), impl('a-y', 50)).verdict, 'Y');
T('a candidate unequal to the server in the repeat pass -> n/a', () => pairVerdict(impl('a-x', 50), impl('a-y', 100), impl('a-x', 50, 0.01, 'unequal'), impl('a-y', 100)).verdict, 'n/a');
T('no repeat pass -> n/a', () => pairVerdict(impl('a-x', 50), impl('a-y', 100), undefined, undefined).verdict, 'n/a');
T('large gain with a large gap (40% gain, floor 50%) -> none', () => pairVerdict(impl('a-x', 60, 0.25), impl('a-y', 100, 0.25), impl('a-x', 60, 0.25), impl('a-y', 100, 0.25)).verdict, 'none');

// ---- R1
const fmtCell = (bin: number[], txt: number[], gaps = 0.01) => ['interp', 'jit', 'aot'].flatMap((b, i) => [impl(`${b}-binary`, bin[i]!, gaps), impl(`${b}-text`, txt[i]!, gaps)]);
const R = (rt: string, cells: Record<string, ImplRun[]>) => run(rt, cells);
const winAll = () => R('r', { 'T-x': fmtCell([50, 50, 50], [100, 100, 100]) });
T('R1 binary wins on all three back ends on all runtimes -> offered', () => ruleFormat('T-x', ['n', 'b', 'w'], { n: winAll(), b: winAll(), w: winAll() }, { n: winAll(), b: winAll(), w: winAll() }).offerBinary, true);
T('R1 binary wins on two back ends, ties on the third -> class none on that runtime, not offered', () => {
  const r = R('r', { 'T-x': fmtCell([50, 50, 98], [100, 100, 100]) });
  return ruleFormat('T-x', ['n'], { n: r }, { n: r }).perRuntime['n']!.cls;
}, 'none');
T('R1 binary wins on two of three runtimes -> not offered', () => ruleFormat('T-x', ['n', 'b', 'w'], { n: winAll(), b: winAll(), w: R('r', { 'T-x': fmtCell([100, 100, 100], [100, 100, 100]) }) }, { n: winAll(), b: winAll(), w: R('r', { 'T-x': fmtCell([100, 100, 100], [100, 100, 100]) }) }).offerBinary, false);
T('R1 text clearly faster on all back ends -> text-wins', () => { const r = R('r', { 'T-x': fmtCell([100, 100, 100], [50, 50, 50]) }); return ruleFormat('T-x', ['n'], { n: r }, { n: r }).perRuntime['n']!.cls; }, 'text-wins');
T('R1 a runtime with no data -> not offered', () => ruleFormat('T-x', ['n', 'w'], { n: winAll() }, { n: winAll() }).offerBinary, false);
T('R1 binary wins only in the main pass -> not offered', () => ruleFormat('T-x', ['n'], { n: winAll() }, { n: R('r', { 'T-x': fmtCell([99, 99, 99], [100, 100, 100]) }) }).offerBinary, false);
T('R1 a back end that is unequal on one runtime is left out of the pairs; the others decide', () => {
  const bad = R('r', { 'T-x': [...fmtCell([50, 50, 50], [100, 100, 100]).filter((i) => !i.name.startsWith('aot')), impl('aot-binary', 50, 0.01, 'unequal'), impl('aot-text', 100)] });
  return ruleFormat('T-x', ['n'], { n: bad }, { n: bad }).perRuntime['n']!.pairs.length;
}, 2);
T('R1 control cell: the same function in both formats (equal numbers) -> no pair stands', () => { const r = R('r', { 'T-text': fmtCell([100, 100, 100], [101, 99, 100]) }); return ruleFormat('T-text', ['n'], { n: r }, { n: r }).perRuntime['n']!.pairs.filter((p) => p.pair.verdict === 'X' || p.pair.verdict === 'Y').length; }, 0);

// ---- R2
const cellsAllVariants = (cells: string[], per: Record<string, number>, gap = 0.01) => Object.fromEntries(cells.map((c) => [c, ['text', 'binary'].flatMap((v) => Object.entries(per).map(([b, m]) => impl(`${b}-${v}`, m, gap)))]));
const ids = Array.from({ length: 15 }, (_, i) => `C${i}`);
T('R2 jit and aot tie, both 3x faster than interp -> roadmap strategy supported, codegen justified, jit-vs-aot all none', () => {
  const r = run('n', cellsAllVariants(ids, { interp: 300, jit: 100, aot: 100 }));
  const b = ruleBackend('n', 'roadmap', r, r, ids);
  return [b.backend, b.classification, b.codegenJustified, b.jitVsAot.none];
}, ['jit', 'supported', true, 30]);
T('R2 workerd-like runtime (code generation refused in a request): roadmap strategy picks aot', () => {
  const r = run('w', cellsAllVariants(ids, { interp: 300, jit: 100, aot: 100 }), false);
  return ruleBackend('w', 'roadmap', r, r, ids).backend;
}, 'aot');
T('R2 aot 30% faster than jit in 3 cells, text variant only (3 of 30 units) -> roadmap (jit) has 3 losses: supported with named exceptions', () => {
  const cells = Object.fromEntries(ids.map((id, c) => [id, ['text', 'binary'].flatMap((v) => Object.entries(c < 3 && v === 'text' ? { interp: 300, jit: 100, aot: 70 } : { interp: 300, jit: 100, aot: 100 }).map(([b, m]) => impl(`${b}-${v}`, m, 0.01)))]));
  const r = run('n', cells);
  const x = ruleBackend('n', 'roadmap', r, r, ids);
  return [x.losses, x.classification];
}, [3, 'supported with named exceptions']);
T('R2 aot 30% faster than jit in 3 cells, both variants (6 of 30 units) -> not supported', () => {
  const cells = Object.fromEntries(ids.map((id, c) => [id, ['text', 'binary'].flatMap((v) => Object.entries(c < 3 ? { interp: 300, jit: 100, aot: 70 } : { interp: 300, jit: 100, aot: 100 }).map(([b, m]) => impl(`${b}-${v}`, m, 0.01)))]));
  const r = run('n', cells);
  const x = ruleBackend('n', 'roadmap', r, r, ids);
  return [x.losses, x.classification];
}, [6, 'not supported']);
T('classification thresholds: 0 supported, 3 exceptions, 4 not supported', () => [classify(0), classify(3), classify(4)], ['supported', 'supported with named exceptions', 'not supported']);
T('R2 codegen justified needs 24 of 30 units: 24 -> true, 23 -> false', () => {
  const mk = (win: number) => { const cells = Object.fromEntries(ids.map((id, c) => [id, ['text', 'binary'].flatMap((v, vi) => { const u = c * 2 + vi; const j = u < win ? 100 : 98; return [impl(`interp-${v}`, 300), impl(`jit-${v}`, u < win ? 100 : 290), impl(`aot-${v}`, j)]; })])); return run('n', cells); };
  const a = mk(24), b = mk(23);
  return [ruleBackend('n', 'roadmap', a, a, ids).codegenJustified, ruleBackend('n', 'roadmap', b, b, ids).codegenJustified];
}, [true, false]);
T('R2 strategy interp: loses whenever a generated back end beats it', () => { const r = run('n', cellsAllVariants(ids, { interp: 300, jit: 100, aot: 100 })); return ruleBackend('n', 'interp', r, r, ids).classification; }, 'not supported');
T('R2 a unit whose repeat pass contradicts is not a loss', () => {
  const m = run('n', cellsAllVariants(['C0'], { interp: 300, jit: 100, aot: 50 }));
  const rp = run('n', cellsAllVariants(['C0'], { interp: 300, jit: 100, aot: 150 }));
  return ruleBackend('n', 'roadmap', m, rp, ['C0']).losses;
}, 0);

let failed = 0;
for (const c of cases) {
  const got = JSON.stringify(c.got()); const want = JSON.stringify(c.want);
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${c.name}${ok ? '' : `  got ${got} want ${want}`}`);
}
console.log(`${cases.length - failed}/${cases.length} cases held`);
process.exit(failed ? 1 : 0);
