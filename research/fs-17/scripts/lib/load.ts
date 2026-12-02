// Loads a results directory (units/*.json + runs/*.tsv) into the shape lib/evaluate.ts takes. Report scripts read only these files.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { Row, Tri, UnitData } from './evaluate.ts';

export interface RunRow extends Row { i: number; lateMs: number; idCaptured: number; ack: number; truthBy: string; trace: string; gapMs: number | null }
export interface Loaded { data: UnitData; meta: any; runs: RunRow[] }

const POINT: Record<string, string> = { B: 'before-commit', L: 'commit-lost', T: 'commit-late', D: 'ok-dropped', K: 'ok-delivered' };
const BY: Record<string, string> = { b: 'both', r: 'row', t: 'trace', x: 'conflict', n: 'none' };

export function loadDir(dir: string): Loaded[] {
  const out: Loaded[] = [];
  for (const f of readdirSync(path.join(dir, 'units')).filter((x) => x.endsWith('.json')).sort()) {
    const meta = JSON.parse(readFileSync(path.join(dir, 'units', f), 'utf8'));
    const rf = path.join(dir, 'runs', f.replace(/\.json$/, '.tsv'));
    if (!existsSync(rf)) continue;
    const text = readFileSync(rf, 'utf8').trim().split('\n');
    const mechs = text[0]!.match(/mechanisms=(\S+)/)![1]!.split(',');
    const runs: RunRow[] = text.slice(2).map((l, i) => {
      const [p, late, flags, tt, gap, vs] = l.split(',') as [string, string, string, string, string, string];
      const verdicts: Record<string, Tri> = {};
      mechs.forEach((m, k) => { verdicts[m] = vs[k] as Tri; });
      return { i, point: POINT[p]!, lateMs: Number(late || 0), idCaptured: Number(flags[0]), ack: Number(flags[1]), truth: tt[0] as 'C' | 'N' | '?', truthBy: BY[tt[1]!]!, trace: tt[2]!, gapMs: gap === '' ? null : Number(gap), verdicts };
    });
    out.push({ meta, runs, data: { unit: meta.unit, profile: meta.profile, shape: meta.shape, engine: meta.engine, rulesSha256: meta.rulesSha256, conflicts: meta.conflicts, unknownTruth: runs.filter((r) => r.truth === '?').length, rows: runs } });
  }
  return out;
}
