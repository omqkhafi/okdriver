// The rule of rules.json as code. Used by apply-rules.ts (real results) and toy-rules.ts (synthetic results with a known answer).
// Nothing else in this study decides 'offered'.
export type Tri = 'C' | 'N' | 'U' | '-';
export interface Row { point: string; truth: 'C' | 'N' | '?'; verdicts: Record<string, Tri> }
export interface UnitData { unit: string; profile: string; shape: string; engine: string; rulesSha256: string; conflicts: number; unknownTruth: number; rows: Row[] }

export interface Cell {
  unit: string; profile: string; shape: string; mechanism: string; point: string;
  n: number; C: number; N: number; U: number;
  wrongSaidCommitted: number; wrongSaidNot: number; wrong: number;
  decisiveShare: number; unknownShare: number; pass: boolean; reasons: string[];
}
export interface Decision { engine: string; shape: string; mechanism: string; planted: boolean; offered: boolean; rejected: boolean; reasons: string[]; cells: number; wrongTotal: number; minCuts: number; worstDecisive: number }

const PLANTED = [
  { id: 'planted-always-committed', engines: ['postgres', 'mysql', 'mariadb'] },
  { id: 'planted-other-xid', engines: ['postgres'] },
  { id: 'planted-other-marker', engines: ['mysql', 'mariadb'] },
];

function mechanismsFor(rules: any): { id: string; planted: boolean; engines: string[]; shapes: string[] | null; profiles: string[] | null }[] {
  const fam = (e: string) => (e === 'mysql-family' ? ['mysql', 'mariadb'] : [e]);
  const real = rules.mechanisms.map((m: any) => ({ id: m.id, planted: false, engines: fam(m.engine), shapes: m.shapes as string[], profiles: m.profiles as string[] }));
  const planted = PLANTED.map((p) => ({ id: p.id, planted: true, engines: p.engines, shapes: null, profiles: null }));
  return [...real, ...planted];
}

export function evaluate(rules: any, units: UnitData[], opts: { expectedSha256?: string } = {}): { cells: Cell[]; decisions: Decision[]; problems: string[] } {
  const need: number = rules.cutsPerPointPerServer;
  const minCuts: number = rules.minimumCutsPerPointPerServer;
  const decisiveMin: number = rules.offered.decisiveShareMin;
  const points: string[] = rules.cutPoints.map((p: any) => p.id);
  const problems: string[] = [];
  const cells: Cell[] = [];
  for (const u of units) {
    if (opts.expectedSha256 && u.rulesSha256 !== opts.expectedSha256) problems.push(`${u.unit}/${u.profile}/${u.shape}: result was produced under a different rules.json (${u.rulesSha256.slice(0, 12)})`);
  }
  const decisions: Decision[] = [];
  const invalid = (u: UnitData) => u.conflicts > 0 || u.unknownTruth > 0 || (opts.expectedSha256 !== undefined && u.rulesSha256 !== opts.expectedSha256);
  const cellOf = (u: UnitData, mech: string, point: string): Cell => {
    const rows = u.rows.filter((r) => r.point === point && (r.verdicts[mech] ?? '-') !== '-');
    let C = 0, N = 0, U = 0, wc = 0, wn = 0;
    for (const r of rows) {
      const v = r.verdicts[mech]!;
      if (v === 'C') { C++; if (r.truth === 'N') wc++; } else if (v === 'N') { N++; if (r.truth === 'C') wn++; } else U++;
    }
    const n = rows.length;
    const reasons: string[] = [];
    const dec = n ? (C + N) / n : 0;
    if (wc + wn > 0) reasons.push(`${wc + wn} wrong (${wc} said committed for not committed, ${wn} said not committed for committed)`);
    if (n < need) reasons.push(`${n} cuts, ${need} needed`);
    if (dec < decisiveMin) reasons.push(`decisive share ${(dec * 100).toFixed(1)}% below ${(decisiveMin * 100).toFixed(0)}%`);
    if (invalid(u)) reasons.push('unit invalid (truth conflict, unknown truth or rules hash mismatch)');
    const c: Cell = { unit: u.unit, profile: u.profile, shape: u.shape, mechanism: mech, point, n, C, N, U, wrongSaidCommitted: wc, wrongSaidNot: wn, wrong: wc + wn, decisiveShare: dec, unknownShare: n ? U / n : 1, pass: reasons.length === 0, reasons };
    return c;
  };

  for (const m of mechanismsFor(rules)) {
    for (const engine of m.engines) {
      const shapes = m.shapes ?? [...new Set(units.filter((u) => u.engine === engine).map((u) => u.shape))];
      for (const shape of shapes) {
        const expectedUnits = rules.units.filter((x: any) => x.engine === engine).flatMap((x: any) => x.profiles.filter((p: string) => !m.profiles || m.profiles.includes(p)).map((p: string) => ({ unit: x.id, profile: p })));
        const mine: Cell[] = []; const reasons: string[] = [];
        for (const eu of expectedUnits) {
          const u = units.find((x) => x.unit === eu.unit && x.profile === eu.profile && x.shape === shape);
          if (!u) { reasons.push(`no result for ${eu.unit}/${eu.profile}/${shape}`); continue; }
          if (!u.rows.some((r) => (r.verdicts[m.id] ?? '-') !== '-')) { if (!m.planted) reasons.push(`${eu.unit}/${eu.profile}/${shape} holds no verdict of ${m.id}`); continue; }
          for (const p of points) mine.push(cellOf(u, m.id, p));
          if (invalid(u)) reasons.push(`${eu.unit}/${eu.profile}/${shape}: unit invalid`);
        }
        if (!mine.length && !reasons.length) continue;
        for (const c of mine) { cells.push(c); if (!c.pass) reasons.push(`${c.unit}/${c.profile}/${c.shape} ${c.point}: ${c.reasons.join('; ')}`); }
        const wrongTotal = mine.reduce((a, c) => a + c.wrong, 0);
        const offered = reasons.length === 0 && mine.length > 0;
        decisions.push({
          engine, shape, mechanism: m.id, planted: m.planted, offered,
          rejected: !offered, reasons, cells: mine.length, wrongTotal,
          minCuts: mine.length ? Math.min(...mine.map((c) => c.n)) : 0, worstDecisive: mine.length ? Math.min(...mine.map((c) => c.decisiveShare)) : 0,
        });
      }
    }
  }
  if (minCuts > need) problems.push('rules.json: minimumCutsPerPointPerServer exceeds cutsPerPointPerServer');
  return { cells, decisions, problems };
}
