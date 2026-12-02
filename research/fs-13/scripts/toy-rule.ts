// The rule on a toy, before any measured run: synthetic result files in the real schema go through the real verdict function.
// Each scenario says in advance what the rule must answer. usage: node scripts/toy-rule.ts   (writes results/toy/summary.json)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prng } from '../lib/prng.ts';
import { verdict, type AllocFile, type BenchFile, type Rules, type Correctness } from './lib/verdict.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rulesText = readFileSync(join(root, 'rules.json'), 'utf8');
const rules = JSON.parse(rulesText) as Rules & { measurement: Rules['measurement'] & { epochs: number; roundsPerEpoch: number } };
const V1 = rules.supersedes!;
const sha = createHash('sha256').update(rulesText).digest('hex');
const LEVELS = rules.levels;

interface Spec {
  ratio: Record<string, number>;            // true time ratio against the reference, per core (default 1)
  procNoise: number;                        // relative sd of the per-process offset (one draw per core, epoch and cell)
  spike: number;                            // mean relative size of the positive spike noise on a sample
  allocRatio: Record<string, number>;       // allocation ratio against the reference
  runtimes: Record<string, Partial<Spec>>;  // per-runtime overrides
}
const DEFAULT: Spec = { ratio: {}, procNoise: 0.03, spike: 0.05, allocRatio: {}, runtimes: {} };

const makeFile = (rt: string, spec: Spec, o: { epochs?: number; hash?: string; startedAt?: string; sumOff?: string } = {}): BenchFile => {
  const s = { ...spec, ...(spec.runtimes[rt] ?? {}), ratio: { ...spec.ratio, ...(spec.runtimes[rt]?.ratio ?? {}) } };
  const r = prng(rt.length * 7919 + Math.round(s.procNoise * 1000));
  const gauss = (): number => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const epochs = o.epochs ?? rules.measurement.epochs;
  const cells = rules.measurement.cells;
  const samples: BenchFile['samples'] = {}, verify: BenchFile['verify'] = {}, alloc: BenchFile['alloc'] = {};
  for (const c of cells) {
    samples[c] = {}; verify[c] = {}; alloc[c] = {};
    const base = c.includes('fragmented') ? 1500 : 300;
    for (const k of rules.measurement.timedCores) {
      const ratio = k === 'hand' || k === 'hand-null' ? 1 : s.ratio[k] ?? 1;
      samples[c]![k] = Array.from({ length: epochs }, () => {
        const proc = 1 + s.procNoise * gauss();
        return Array.from({ length: rules.measurement.roundsPerEpoch }, () => base * ratio * proc * (1 + s.spike * -Math.log(1 - r())));
      });
      verify[c]![k] = { events: 100, sum: k === o.sumOff ? 999 : 12345 };
    }
    for (const k of rules.measurement.allocCores) {
      const ratio = k === 'hand' || k === 'hand-null' ? 1 : s.allocRatio[k] ?? 1;
      alloc[c]![k] = { bytesPerMessage: 300 * ratio * (k === 'hand-null' ? 1.004 : 1) };
    }
  }
  return {
    rulesSha256: o.hash ?? V1.sha256, startedAt: o.startedAt ?? new Date(Date.parse(V1.frozenAt) + 60e3).toISOString(),
    runtime: { name: rt, version: 'toy' }, params: { epochs, rounds: rules.measurement.roundsPerEpoch }, cells: cells.map((id) => ({ id })), cores: rules.measurement.timedCores, verify, samples, alloc,
  };
};
const ALL = (spec: Spec, o: Parameters<typeof makeFile>[2] = {}): BenchFile[] => rules.runtimes.map((rt) => makeFile(rt, spec, o));
/** the allocation phase of version 2, run alone: its own file, its own hash */
const ALLOCS = (spec: Spec, o: { hash?: string; startedAt?: string } = {}): Record<string, AllocFile> => {
  const f = makeFile('node', spec);
  return { node: { rulesSha256: o.hash ?? sha, startedAt: o.startedAt ?? new Date(Date.parse(rules.frozenAt) + 60e3).toISOString(), runtime: { name: 'node' }, params: { repeats: 7 }, alloc: f.alloc } };
};
const good: Correctness = { ok: true, reasons: [] };
const ladder = (s0: number, s1: number, s2: number, s3: number): Record<string, number> => ({ [LEVELS[0]!]: s0, [LEVELS[1]!]: s1, [LEVELS[2]!]: s2, [LEVELS[3]!]: s3, 'plant:redo-quarter-s1': 1.25, 'plant:redo-all-s1': 1.6, 'plant:shadow-s1': 2.0 });
const AL = { 'plant:alloc-s1': 1.3, 'plant:shadow-s1': 1 };

interface Scenario { name: string; spec: Spec; fileOpts?: Parameters<typeof makeFile>[2]; allocOpts?: Parameters<typeof ALLOCS>[1]; correctness?: Correctness; expectAdopted: string | null | 'by-band'; extra?: (v: ReturnType<typeof verdict>) => string | null }
const A_LEVELS = (a0: number, a1: number, a2: number, a3: number): Record<string, number> => ({ ...AL, [LEVELS[0]!]: a0, [LEVELS[1]!]: a1, [LEVELS[2]!]: a2, [LEVELS[3]!]: a3 });
const scenarios: Scenario[] = [
  { name: 'generic is 1.6x slower, switch is equal, the rest faster', spec: { ...DEFAULT, ratio: ladder(1.6, 1.0, 0.5, 0.4), allocRatio: A_LEVELS(3, 1, 0.1, 0.1) }, expectAdopted: LEVELS[1]! },
  { name: 'switch is 2% slower on a quiet instrument: inside the floor band, adopted', spec: { ...DEFAULT, procNoise: 0.005, spike: 0.005, ratio: ladder(1.6, 1.02, 0.5, 0.4), allocRatio: A_LEVELS(3, 1, 0.1, 0.1) }, expectAdopted: LEVELS[1]!,
    extra: (v) => (v.runtimes.every((r) => r.cells.every((c) => c.band === 0.05 && c.cores[LEVELS[3]!]!.faster)) ? null : 'band or faster flag wrong') },
  { name: 'the generic core is already equal', spec: { ...DEFAULT, ratio: ladder(1.0, 1.0, 0.9, 0.9), allocRatio: A_LEVELS(1, 1, 0.5, 0.5) }, expectAdopted: LEVELS[0]! },
  { name: 'switch is 15% slower than the band: first adoption at the third level', spec: { ...DEFAULT, procNoise: 0.01, spike: 0.01, ratio: ladder(1.6, 1.15, 1.0, 0.9), allocRatio: A_LEVELS(3, 1, 0.5, 0.5) }, expectAdopted: LEVELS[2]! },
  { name: 'switch is 4% slower: the verdict must follow the band the null measured', spec: { ...DEFAULT, procNoise: 0.02, spike: 0.02, ratio: ladder(1.6, 1.04, 1.3, 1.3), allocRatio: A_LEVELS(3, 1, 0.5, 0.5) }, expectAdopted: 'by-band',
    extra: (v) => {
      const inBand = v.runtimes.every((r) => r.cells.every((c) => c.cores[LEVELS[1]!]!.median <= 1 + c.band));
      return v.adoptedLevel === (inBand ? LEVELS[1]! : null) ? null : `adopted ${v.adoptedLevel} but the switch level ${inBand ? 'is' : 'is not'} inside the band everywhere`;
    } },
  { name: 'every level 1.1x slower with a quiet instrument: nothing is adopted', spec: { ...DEFAULT, procNoise: 0.01, spike: 0.01, ratio: ladder(1.1, 1.1, 1.1, 1.1), allocRatio: A_LEVELS(3, 1, 0.5, 0.5) }, expectAdopted: null },
  { name: 'too noisy: process noise 30%, band above bandMax, no verdict anywhere', spec: { ...DEFAULT, procNoise: 0.3, ratio: ladder(1.6, 1.0, 0.5, 0.4), allocRatio: A_LEVELS(3, 1, 0.5, 0.5) }, expectAdopted: null,
    extra: (v) => Object.values(v.levels).every((l) => Object.values(l.timing).every((t) => t === 'no verdict')) ? null : 'a noisy runtime still gave a verdict' },
  { name: 'insensitive: the shadow plant (2x) shows as 1.02x', spec: { ...DEFAULT, ratio: { ...ladder(1.6, 1.0, 0.5, 0.4), 'plant:shadow-s1': 1.02 }, allocRatio: A_LEVELS(3, 1, 0.5, 0.5) }, expectAdopted: null },
  { name: 'allocation: switch allocates 2x the hand-written core, others do not', spec: { ...DEFAULT, procNoise: 0.01, spike: 0.01, ratio: ladder(1.6, 1.0, 0.9, 0.9), allocRatio: A_LEVELS(3, 2, 0.5, 0.5) }, expectAdopted: LEVELS[2]! },
  { name: 'allocation plant not detected (the plant allocates as much as the hand-written core)', spec: { ...DEFAULT, ratio: ladder(1.0, 1.0, 1.0, 1.0), allocRatio: { ...A_LEVELS(1, 1, 1, 1), 'plant:alloc-s1': 1.0 } }, expectAdopted: null },
  { name: 'one runtime fails: workerd 1.3x slower on the switch level', spec: { ...DEFAULT, procNoise: 0.01, spike: 0.01, ratio: ladder(1.6, 1.0, 0.9, 0.9), allocRatio: A_LEVELS(3, 1, 0.5, 0.5), runtimes: { workerd: { ratio: { [LEVELS[1]!]: 1.3 } } } }, expectAdopted: LEVELS[2]! },
  { name: 'fast but wrong: one mismatch in the correctness run', spec: { ...DEFAULT, ratio: ladder(1.0, 1.0, 0.5, 0.4), allocRatio: A_LEVELS(1, 1, 0.5, 0.5) }, correctness: { ok: false, reasons: ['1 mismatch'] }, expectAdopted: null },
  { name: 'budget not reached: 8 epochs instead of the frozen number', spec: { ...DEFAULT, ratio: ladder(1.0, 1.0, 0.5, 0.4), allocRatio: A_LEVELS(1, 1, 0.5, 0.5) }, fileOpts: { epochs: rules.measurement.epochs - 1 }, expectAdopted: null },
  { name: 'timing result carries a hash that is neither version', spec: { ...DEFAULT, ratio: ladder(1.0, 1.0, 0.5, 0.4), allocRatio: A_LEVELS(1, 1, 0.5, 0.5) }, fileOpts: { hash: 'x'.repeat(64) }, expectAdopted: null },
  { name: 'timing result with the version 1 hash but started before version 1 was frozen', spec: { ...DEFAULT, ratio: ladder(1.0, 1.0, 0.5, 0.4), allocRatio: A_LEVELS(1, 1, 0.5, 0.5) }, fileOpts: { startedAt: new Date(Date.parse(V1.frozenAt) - 1000).toISOString() }, expectAdopted: null },
  { name: 'allocation file carries the version 1 hash', spec: { ...DEFAULT, ratio: ladder(1.0, 1.0, 0.5, 0.4), allocRatio: A_LEVELS(1, 1, 0.5, 0.5) }, allocOpts: { hash: V1.sha256 }, expectAdopted: null },
  { name: 'allocation file started before version 2 was frozen', spec: { ...DEFAULT, ratio: ladder(1.0, 1.0, 0.5, 0.4), allocRatio: A_LEVELS(1, 1, 0.5, 0.5) }, allocOpts: { startedAt: new Date(Date.parse(rules.frozenAt) - 1000).toISOString() }, expectAdopted: null },
  { name: 'a core computed another checksum than the hand-written one', spec: { ...DEFAULT, ratio: ladder(1.0, 1.0, 0.5, 0.4), allocRatio: A_LEVELS(1, 1, 0.5, 0.5) }, fileOpts: { sumOff: LEVELS[0]! }, expectAdopted: null },
];

const rows = scenarios.map((s) => {
  const v = verdict(rules, sha, ALL(s.spec, s.fileOpts), s.correctness ?? good, ALLOCS(s.spec, s.allocOpts));
  const extra = s.extra?.(v) ?? null;
  const ok = (s.expectAdopted === 'by-band' || v.adoptedLevel === s.expectAdopted) && extra === null;
  const band = v.runtimes[0]!.cells.length ? Math.max(...v.runtimes[0]!.cells.map((c) => c.band)) : null;
  return { scenario: s.name, expected: s.expectAdopted, got: v.adoptedLevel, maxBandNode: band, ok, note: extra, timing: Object.fromEntries(LEVELS.map((l) => [l, v.levels[l]!.timing])), allocation: Object.fromEntries(LEVELS.map((l) => [l, v.levels[l]!.allocation])) };
});
mkdirSync(join(root, 'results/toy'), { recursive: true });
writeFileSync(join(root, 'results/toy/summary.json'), JSON.stringify({ rulesSha256: sha, ranAt: new Date().toISOString(), rows }, null, 1));
for (const r of rows) console.log(`${r.ok ? 'ok  ' : 'FAIL'} expected ${String(r.expected).padEnd(14)} got ${String(r.got).padEnd(14)} band ${r.maxBandNode?.toFixed(3)}  ${r.scenario}${r.note ? ' [' + r.note + ']' : ''}`);
if (rows.some((r) => !r.ok)) process.exit(1);
