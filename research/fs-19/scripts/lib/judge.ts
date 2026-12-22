// The frozen rule (rules.json) as a function of the result rows, so `bun test` can check it on hand-made rows.
export interface Row { cell: string; variant?: string; late: number; absorbed: number; otherClientHits?: number; sent: number }
export interface TargetRows { target: string; rows: Row[] }
export const FENCES = { F1: 0, F2: 1, F3: 1 } as const;
export type Fence = keyof typeof FENCES;

export const decidingCells = (target: string): string[] => (target.startsWith('direct-') ? ['sweep', 'tx', 'freeze'] : ['sweep', 'cross', 'tx']);

export interface Cellwise { late: number; sent: number; absorbed: number }
/** Late hits of one variant on one target over its deciding cells; `missing` lists deciding cells with no row. */
export function score(t: TargetRows, v: string): Cellwise & { missing: string[] } {
  const rows = t.rows.filter((r) => r.variant === v && decidingCells(t.target).includes(r.cell));
  const sum = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);
  return {
    late: sum((r) => r.late + (r.otherClientHits ?? 0)),
    sent: sum((r) => r.sent),
    absorbed: sum((r) => r.absorbed),
    missing: decidingCells(t.target).filter((c) => !rows.some((r) => r.cell === c)),
  };
}

export interface Verdict { outcome: 'a' | 'b' | 'c' | 'incomplete'; variant?: Fence; passes: Record<string, string[]>; failsOn: Record<string, string[]> }
export function judge(targets: TargetRows[], required: string[]): Verdict {
  const passes: Record<string, string[]> = {}, failsOn: Record<string, string[]> = {};
  const incomplete: string[] = [];
  for (const v of Object.keys(FENCES)) {
    passes[v] = []; failsOn[v] = [];
    for (const t of targets) {
      const s = score(t, v);
      if (s.late > 0) failsOn[v]!.push(t.target);
      else if (s.missing.length) incomplete.push(`${t.target} ${v}: ${s.missing.join(',')}`);
      else passes[v]!.push(t.target);
    }
  }
  const variants = Object.keys(FENCES) as Fence[]; // already in the order of preference
  const all = variants.find((v) => FENCES[v] <= 1 && required.every((r) => passes[v]!.includes(r)));
  if (all) return { outcome: 'a', variant: all, passes, failsOn };
  const directs = required.filter((r) => r.startsWith('direct-'));
  const some = variants.find((v) => directs.every((d) => passes[v]!.includes(d)));
  if (some && !incomplete.length) return { outcome: 'b', variant: some, passes, failsOn };
  if (variants.every((v) => directs.some((d) => failsOn[v]!.includes(d)))) return { outcome: 'c', passes, failsOn };
  return { outcome: 'incomplete', passes, failsOn };
}
