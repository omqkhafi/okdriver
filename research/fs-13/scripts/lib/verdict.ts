// The frozen rule of rules.json as code. Used by scripts/apply-rules.ts on the committed result files and by scripts/toy-rule.ts on synthetic ones.
export interface Rules {
  id: string; frozenAt: string;
  levels: string[]; reference: string;
  measurement: { timedCores: string[]; cells: string[]; epochs: number; roundsPerEpoch: number; allocCores: string[] };
  noise: { nullCore: string; sensitivityPlant: string; bandFloor: number; bandMax: number };
  allocation: { runtimes: string[]; nullCore: string; plant: string; bandFloor: number; bandMax: number };
  runtimes: string[];
  supersedes?: { sha256: string; frozenAt: string };
}
export interface AllocFile { rulesSha256: string; startedAt: string; runtime: { name: string }; params: { repeats: number }; alloc: BenchFile['alloc'] }
export interface BenchFile {
  rulesSha256: string; startedAt: string;
  runtime: { name: string; version: string };
  params: { epochs: number; rounds: number };
  cells: { id: string }[]; cores: string[];
  verify: Record<string, Record<string, { events: number; sum: number }>>;
  samples: Record<string, Record<string, number[][]>>;
  alloc: Record<string, Record<string, { bytesPerMessage: number } | null>>;
}
export interface Correctness { ok: boolean; reasons: string[] }

export const median = (a: number[]): number => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2; };

export interface CoreCell { ratios: number[]; median: number; withinNoise: boolean; faster: boolean; detected: boolean }
export interface CellVerdict { cell: string; band: number; nullRatios: number[]; resolved: boolean; why: string[]; sensitivity: CoreCell | null; cores: Record<string, CoreCell> }
export interface RuntimeVerdict {
  runtime: string; refused: string[]; allocRefused: string[]; cells: CellVerdict[];
  /** per level: passes timing on this runtime (every cell resolved and within noise) */
  levels: Record<string, { pass: boolean; noVerdict: boolean; failingCells: string[] }>;
  alloc: null | { cells: { cell: string; band: number; nullRatio: number; resolved: boolean; plantDetected: boolean; ratios: Record<string, number> }[]; levels: Record<string, { pass: boolean; noVerdict: boolean }> };
}

/** A timing file may carry the hash of the rules this file supersedes (version 2 amends only the allocation plant); then the older frozenAt applies. */
const frozenFor = (rules: Rules, rulesSha: string, hash: string): string | null =>
  hash === rulesSha ? rules.frozenAt : rules.supersedes && hash === rules.supersedes.sha256 ? rules.supersedes.frozenAt : null;
export const checkAlloc = (rules: Rules, rulesSha: string, a: AllocFile): string[] => {
  const r: string[] = [];
  if (a.rulesSha256 !== rulesSha) r.push('allocation file carries another rules hash');
  else if (Date.parse(a.startedAt) < Date.parse(rules.frozenAt)) r.push('allocation file started before the rules were frozen');
  for (const c of rules.measurement.cells) for (const k of rules.measurement.allocCores) if (!a.alloc[c]?.[k]) r.push(`allocation missing: ${c} / ${k}`);
  return r;
};
export const checkFile = (rules: Rules, rulesSha: string, f: BenchFile): string[] => {
  const r: string[] = [];
  const frozen = frozenFor(rules, rulesSha, f.rulesSha256);
  if (frozen === null) r.push('result carries another rules hash');
  else if (Date.parse(f.startedAt) < Date.parse(frozen)) r.push('result started before the rules were frozen');
  if (f.params.epochs !== rules.measurement.epochs) r.push(`epochs ${f.params.epochs} != ${rules.measurement.epochs}`);
  if (f.params.rounds !== rules.measurement.roundsPerEpoch) r.push(`rounds ${f.params.rounds} != ${rules.measurement.roundsPerEpoch}`);
  for (const c of rules.measurement.cells) for (const k of rules.measurement.timedCores) {
    const s = f.samples[c]?.[k];
    if (!s || s.length !== rules.measurement.epochs || s.some((e) => e.length !== rules.measurement.roundsPerEpoch)) r.push(`budget not reached: ${c} / ${k}`);
    const v = f.verify[c]?.[k], h = f.verify[c]?.[rules.reference];
    if (!k.startsWith('plant:') && v && h && (v.sum !== h.sum || v.events !== h.events)) r.push(`checksum differs from ${rules.reference}: ${c} / ${k}`);
  }
  return r;
};

export const runtimeVerdict = (rules: Rules, rulesSha: string, f: BenchFile, a?: AllocFile): RuntimeVerdict => {
  const refused = checkFile(rules, rulesSha, f);
  const allocRefused = a ? checkAlloc(rules, rulesSha, a) : [];
  const out: RuntimeVerdict = { runtime: f.runtime.name, refused, allocRefused, cells: [], levels: {}, alloc: null };
  if (refused.length) return out;
  const epochValue = (c: string, k: string): number[] => f.samples[c]![k]!.map((r) => Math.min(...r));
  const stat = (ratios: number[], band: number): CoreCell => { const m = median(ratios); return { ratios, median: m, withinNoise: m <= 1 + band, faster: m < 1 - band, detected: m > 1 + band }; };
  for (const c of rules.measurement.cells) {
    const ref = epochValue(c, rules.reference);
    const ratio = (k: string): number[] => epochValue(c, k).map((x, i) => x / ref[i]!);
    const nullRatios = ratio(rules.noise.nullCore);
    const band = Math.max(rules.noise.bandFloor, ...nullRatios.map((x) => Math.abs(x - 1)));
    const cores: Record<string, CoreCell> = {};
    for (const k of rules.measurement.timedCores) if (k !== rules.reference) cores[k] = stat(ratio(k), band);
    const sensitivity = cores[rules.noise.sensitivityPlant] ?? null;
    const why: string[] = [];
    if (band > rules.noise.bandMax) why.push(`null band ${band.toFixed(3)} above bandMax ${rules.noise.bandMax}`);
    if (!sensitivity?.detected) why.push('the slowdown plant is not outside the band: the instrument cannot see a slower core in this cell');
    out.cells.push({ cell: c, band, nullRatios, resolved: why.length === 0, why, sensitivity, cores });
  }
  for (const l of rules.levels) {
    const failing = out.cells.filter((x) => x.resolved && !x.cores[l]!.withinNoise).map((x) => x.cell);
    const noVerdict = out.cells.some((x) => !x.resolved);
    out.levels[l] = { pass: !noVerdict && failing.length === 0, noVerdict, failingCells: failing };
  }
  if (rules.allocation.runtimes.includes(f.runtime.name) && allocRefused.length === 0) {
    const allocSrc = a ? a.alloc : f.alloc;
    const cells = rules.measurement.cells.map((c) => {
      const a = (k: string): number => allocSrc[c]?.[k]?.bytesPerMessage ?? NaN;
      const h = a(rules.reference);
      const nullRatio = a(rules.allocation.nullCore) / h;
      const band = Math.max(rules.allocation.bandFloor, Math.abs(nullRatio - 1));
      const ratios: Record<string, number> = {};
      for (const k of [...rules.levels, rules.allocation.plant]) ratios[k] = a(k) / h;
      return { cell: c, band, nullRatio, resolved: Number.isFinite(band) && band <= rules.allocation.bandMax && ratios[rules.allocation.plant]! > 1 + band, plantDetected: ratios[rules.allocation.plant]! > 1 + band, ratios };
    });
    const levels: Record<string, { pass: boolean; noVerdict: boolean }> = {};
    for (const l of rules.levels) {
      const noVerdict = cells.some((x) => !x.resolved);
      levels[l] = { pass: !noVerdict && cells.every((x) => x.ratios[l]! <= 1 + x.band), noVerdict };
    }
    out.alloc = { cells, levels };
  }
  return out;
};

export interface Verdict {
  runtimes: RuntimeVerdict[];
  levels: Record<string, { correct: boolean; timing: Record<string, 'pass' | 'fail' | 'no verdict' | 'refused'>; allocation: 'pass' | 'fail' | 'no verdict' | 'not measured' | 'refused'; adopted: boolean }>;
  adoptedLevel: string | null;
  summary: string;
}
export const verdict = (rules: Rules, rulesSha: string, files: BenchFile[], correctness: Correctness, allocFiles: Record<string, AllocFile> = {}): Verdict => {
  const runtimes = files.map((f) => runtimeVerdict(rules, rulesSha, f, allocFiles[f.runtime.name]));
  const levels: Verdict['levels'] = {};
  let adoptedLevel: string | null = null;
  for (const l of rules.levels) {
    const timing: Record<string, 'pass' | 'fail' | 'no verdict' | 'refused'> = {};
    for (const rt of rules.runtimes) {
      const v = runtimes.find((x) => x.runtime === rt);
      timing[rt] = !v || v.refused.length ? 'refused' : v.levels[l]!.noVerdict ? 'no verdict' : v.levels[l]!.pass ? 'pass' : 'fail';
    }
    const av = runtimes.find((x) => x.alloc)?.alloc?.levels[l];
    const allocation = runtimes.some((x) => x.allocRefused.length) ? 'refused' : !av ? 'not measured' : av.noVerdict ? 'no verdict' : av.pass ? 'pass' : 'fail';
    const adopted = correctness.ok && Object.values(timing).every((t) => t === 'pass') && allocation === 'pass';
    levels[l] = { correct: correctness.ok, timing, allocation, adopted };
    if (adopted && adoptedLevel === null) adoptedLevel = l;
  }
  const summary = !correctness.ok ? `no adoption: correctness failed (${correctness.reasons.join('; ')})`
    : adoptedLevel ? `first level within noise on every runtime and cell, with allocation not above the hand-written core: ${adoptedLevel}`
      : 'no level is within noise on every runtime and cell with allocation not above the hand-written core';
  return { runtimes, levels, adoptedLevel, summary };
};
