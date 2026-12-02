// Every core module of the study, by id. Paths are relative to the study folder.
import { OUTPUTS } from '../gen/generate.ts';

export interface CoreEntry { id: string; path: string; kind: 'hand' | 'generated' | 'plant'; level?: number; plant?: string }
export const LEVEL_IDS = ['s0-generic', 's1-switch', 's2-no-alloc', 's3-fixed-width'] as const;
export const CORES: CoreEntry[] = [
  { id: 'hand', path: 'cores/hand.ts', kind: 'hand' },
  ...OUTPUTS.filter((o) => !o.opts.plant).map((o): CoreEntry => ({ id: LEVEL_IDS[o.opts.level]!, path: o.path, kind: 'generated', level: o.opts.level })),
  ...OUTPUTS.filter((o) => o.opts.plant).map((o): CoreEntry => ({ id: `plant:${o.opts.plant}-s${o.opts.level}`, path: o.path, kind: 'plant', level: o.opts.level, plant: o.opts.plant! })),
];
export const coreById = (id: string): CoreEntry => {
  const c = CORES.find((x) => x.id === id);
  if (!c) throw new Error(`no core ${id}`);
  return c;
};
