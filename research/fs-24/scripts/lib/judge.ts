// The frozen rule (rules.json) as a function of the result rows, so `bun test` can check it on hand-made rows.
// Adapted from research/fs-19/scripts/lib/judge.ts.
export interface Row { cell: string; variant?: string; late: number; sent: number; onTarget?: number; otherClientHits?: number; connLost?: number }
export interface TargetRows { target: string; rows: Row[] }
/** The fences that both engine families can run, in the order of preference. */
export const FENCES = ['F1', 'F2'] as const;
export const MARIADB_FENCES = ['F3', 'F4', 'F5'] as const;

export const decidingCells = (target: string): string[] => (target.startsWith('direct-') ? ['sweep', 'idle'] : ['sweep', 'idle', 'cross']);

export function score(t: TargetRows, v: string): { late: number; sent: number; missing: string[] } {
  const rows = t.rows.filter((r) => r.variant === v && decidingCells(t.target).includes(r.cell));
  return {
    late: rows.reduce((a, r) => a + r.late + (r.otherClientHits ?? 0), 0),
    sent: rows.reduce((a, r) => a + r.sent, 0),
    missing: decidingCells(t.target).filter((c) => !rows.some((r) => r.cell === c && r.sent > 0)),
  };
}

/** False when the reach cell ran and KILL never interrupted the running statement. */
export const reaches = (t: TargetRows): boolean => !t.rows.some((r) => r.cell === 'reach' && r.variant === 'F1' && r.onTarget === 0);

export type Status = 'passes' | 'fails' | 'incomplete';
export const status = (t: TargetRows, v: string): Status => {
  const s = score(t, v);
  return s.late > 0 || !reaches(t) ? 'fails' : s.missing.length ? 'incomplete' : 'passes';
};

export interface Verdict { outcome: 'a' | 'b' | 'c' | 'incomplete'; variant?: string; gaps: string[]; noSafeCancel: string[] }
export function judge(targets: TargetRows[], required: string[]): Verdict {
  const of = (name: string) => targets.find((t) => t.target === name) ?? { target: name, rows: [] };
  const all = FENCES.find((v) => required.every((r) => status(of(r), v) === 'passes'));
  if (all) return { outcome: 'a', variant: all, gaps: [], noSafeCancel: [] };
  const noSafeCancel: string[] = [], gaps: string[] = [], open: string[] = [];
  for (const r of required) {
    const ss = FENCES.map((v) => status(of(r), v));
    if (ss.every((s) => s === 'fails')) noSafeCancel.push(r);
    else if (!ss.includes('passes')) open.push(r);
  }
  if (open.length) return { outcome: 'incomplete', gaps: open, noSafeCancel };
  const variant = FENCES.find((v) => required.every((r) => noSafeCancel.includes(r) || status(of(r), v) === 'passes'));
  gaps.push(...noSafeCancel);
  return { outcome: noSafeCancel.length ? 'c' : 'b', variant, gaps, noSafeCancel };
}
