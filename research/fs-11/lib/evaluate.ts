// The frozen rules of rules.json applied to result files. Pure functions: scripts/apply-rules.ts (committed results) and
// scripts/toy-rules.ts (synthetic results with known answers) both call them.
export type Engine = 'postgres' | 'mysql' | 'mariadb';
export interface FieldRes { checked: number; mismatch: number; shown: boolean }
export interface FieldsFile { unit: string; engine: Engine; fields: Record<string, FieldRes> }
export interface ModeRes { policy: string; fault: string | null; cuts: number; lost: number; duplicate: number; partial: number; corrupt: number; order: number; rolledBackLeak: number; unfinishedRuns?: number }
export interface RunsFile { unit: string; engine: Engine; modes: Record<string, ModeRes> }
export interface UnitRef { id: string; engine: Engine }

export type Status = 'verified' | 'mismatch' | 'unverifiable' | 'missing';
export const unitStatus = (r: FieldRes | undefined): Status => (!r ? 'missing' : !r.shown || r.checked === 0 ? 'unverifiable' : r.mismatch > 0 ? 'mismatch' : 'verified');

export interface FieldDecision { id: string; perUnit: Record<string, Status>; perEngine: Record<Engine, Status | 'partial'>; decision: 'core' | 'extension'; verifiedOn: string[] }

export function decideFields(candidates: string[], units: UnitRef[], files: Record<string, FieldsFile | undefined>): FieldDecision[] {
  const engines: Engine[] = ['postgres', 'mysql', 'mariadb'];
  return candidates.map((id) => {
    const perUnit: Record<string, Status> = {};
    for (const u of units) perUnit[u.id] = unitStatus(files[u.id]?.fields[id]);
    const perEngine = {} as FieldDecision['perEngine'];
    for (const e of engines) {
      const st = units.filter((u) => u.engine === e).map((u) => perUnit[u.id]!);
      perEngine[e] = st.length === 0 ? 'missing' : st.every((s) => s === 'verified') ? 'verified' : st.some((s) => s === 'verified') ? 'partial' : st.includes('missing') ? 'missing' : st.includes('mismatch') ? 'mismatch' : 'unverifiable';
    }
    const core = engines.every((e) => perEngine[e] === 'verified');
    return { id, perUnit, perEngine, decision: core ? 'core' : 'extension', verifiedOn: units.filter((u) => perUnit[u.id] === 'verified').map((u) => u.id) };
  });
}

export interface ResumeDecision { engine: Engine; units: Record<string, { cuts: number; lost: number; partial: number; duplicate: number; corrupt: number; order: number; leak: number; ok: boolean }>; correct: boolean; exactlyOnceInOrder: boolean; reasons: string[] }

export function decideResume(minCuts: number, units: UnitRef[], files: Record<string, RunsFile | undefined>): ResumeDecision[] {
  const out: ResumeDecision[] = [];
  for (const engine of ['postgres', 'mysql', 'mariadb'] as Engine[]) {
    const d: ResumeDecision = { engine, units: {}, correct: true, exactlyOnceInOrder: true, reasons: [] };
    for (const u of units.filter((x) => x.engine === engine)) {
      const m = files[u.id]?.modes['immediate'];
      if (!m) { d.correct = false; d.exactlyOnceInOrder = false; d.reasons.push(`${u.id}: no immediate run`); continue; }
      const ok = m.cuts >= minCuts && m.lost === 0 && m.partial === 0;
      d.units[u.id] = { cuts: m.cuts, lost: m.lost, partial: m.partial, duplicate: m.duplicate, corrupt: m.corrupt, order: m.order, leak: m.rolledBackLeak, ok };
      if (!ok) { d.correct = false; d.reasons.push(`${u.id}: cuts ${m.cuts} (need ${minCuts}), lost ${m.lost}, partial ${m.partial}`); }
      if (!ok || m.duplicate || m.corrupt || m.order || m.rolledBackLeak) d.exactlyOnceInOrder = false;
    }
    out.push(d);
  }
  return out;
}

export interface FaultDecision { engine: Engine; unit: string; fault: string; checks: Record<string, number>; caught: boolean }
const CHECKS = ['lost', 'partial', 'duplicate', 'corrupt', 'order', 'rolledBackLeak'] as const;
export function decideFaults(faults: string[], units: UnitRef[], files: Record<string, RunsFile | undefined>): FaultDecision[] {
  const out: FaultDecision[] = [];
  for (const u of units) for (const f of faults) {
    const m = files[u.id]?.modes[`fault:${f}`];
    if (!m) continue;
    const checks = Object.fromEntries(CHECKS.map((c) => [c, m[c]])) as Record<string, number>;
    out.push({ engine: u.engine, unit: u.id, fault: f, checks, caught: CHECKS.some((c) => m[c] > 0) });
  }
  return out;
}

/** True when every engine has every planted fault run and caught. */
export const allFaultsCaught = (faults: string[], decisions: FaultDecision[]): boolean =>
  (['postgres', 'mysql', 'mariadb'] as Engine[]).every((e) => faults.every((f) => decisions.some((d) => d.engine === e && d.fault === f && d.caught)));
