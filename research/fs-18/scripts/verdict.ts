// The decision rule of rules.json as a function. Used by apply-rules.ts (real results) and toy.ts (synthetic results).
export interface ConfigVerdict {
  server: string; strategy: string; tracker: string;
  budgetReached: boolean; fuzzCases: number; fuzzBreaks: number; probeCases: number; probeBreaks: number;
  sequences: number; trackedEqualPercent: number; pass: boolean; why: string[];
}
export interface ProfileVerdict { profile: string; verdict: 'Opt-in possible' | 'Reject'; passing: { strategy: string; tracker: string }[]; defaultConfig: { strategy: string; tracker: string; pass: boolean }; servers: Record<string, ConfigVerdict[]> }

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

export function configVerdict(rules: any, server: string, fuzz: any, mut: any, strategy: string, tracker: string): ConfigVerdict {
  const why: string[] = [];
  const cells: any[] = fuzz?.strategies?.[strategy]?.cells ?? [];
  const fb = rules.budgets.fuzz;
  const budgetF = cells.length === fb.cellsPerServerAndStrategy && cells.every((c) => c.cases >= fb.casesPerCell);
  if (!budgetF) why.push(`fuzz budget not reached (${cells.length} cells, ${cells.reduce((a, c) => a + c.cases, 0)} cases)`);
  const fuzzBreaks = cells.reduce((a, c) => a + sum(c.structural), 0);
  const fuzzCases = cells.reduce((a, c) => a + c.cases, 0);
  if (fuzzBreaks > rules.gates.structuralBreaksMax) why.push(`${fuzzBreaks} structural breaks in the fuzz cells`);
  const tr = mut?.trackers?.[tracker], pr = mut?.probes?.[tracker]?.[strategy];
  const mb = rules.budgets.mutation;
  const seq = tr?.sequences ?? 0, probeCases = pr?.cases ?? 0;
  const budgetM = seq >= mb.sequencesPerServer && probeCases >= mb.sequencesPerServer * mb.probesPerSequenceAndTracker;
  if (!budgetM) why.push(`mutation budget not reached (${seq} sequences, ${probeCases} probes)`);
  const probeBreaks = pr ? sum(pr.structural) : 0;
  if (probeBreaks > rules.gates.structuralBreaksMax) why.push(`${probeBreaks} structural breaks in the post-mutation probes`);
  const needsMode = rules.configurations.stateNeeded[strategy].includes('sqlMode');
  const equal = tr ? (needsMode ? tr.equalEscape : tr.equalHex) : 0;
  const pct = seq ? (100 * equal) / seq : 0;
  if (pct < rules.gates.trackedEqualsActualMinPercent) why.push(`tracked state equals actual state in ${pct.toFixed(2)}% of ${seq} sequences (${equal} of ${seq})`);
  const pass = why.length === 0;
  return { server, strategy, tracker, budgetReached: budgetF && budgetM, fuzzCases, fuzzBreaks, probeCases, probeBreaks, sequences: seq, trackedEqualPercent: pct, pass, why };
}

export function profileVerdicts(rules: any, fuzz: Record<string, any>, mut: Record<string, any>): ProfileVerdict[] {
  const out: ProfileVerdict[] = [];
  for (const [profile, servers] of Object.entries<string[]>(rules.profiles)) {
    const per: Record<string, ConfigVerdict[]> = {};
    for (const s of servers) per[s] = rules.configurations.strategies.flatMap((st: string) => rules.configurations.trackers.map((tr: string) => configVerdict(rules, s, fuzz[s], mut[s], st, tr)));
    const passing: { strategy: string; tracker: string }[] = [];
    for (const st of rules.configurations.strategies) for (const tr of rules.configurations.trackers)
      if (servers.every((s) => per[s]!.find((c) => c.strategy === st && c.tracker === tr)!.pass)) passing.push({ strategy: st, tracker: tr });
    const d = rules.configurations.default;
    out.push({ profile, verdict: passing.length ? 'Opt-in possible' : 'Reject', passing, defaultConfig: { ...d, pass: passing.some((p) => p.strategy === d.strategy && p.tracker === d.tracker) }, servers: per });
  }
  return out;
}
