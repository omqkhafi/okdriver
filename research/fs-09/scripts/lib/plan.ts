// Plans: a column list with a type and a wire format per column. Cells: the plans measured together.
export type TypeName = 'int2' | 'int4' | 'int8b' | 'int8n' | 'float8' | 'numeric' | 'bool' | 'text' | 'timestamptz' | 'date' | 'uuid' | 'bytea' | 'jsonb';
export type Fmt = 'text' | 'binary';
export interface Col { name: string; type: TypeName; fmt: Fmt }
export type Plan = Col[];

export const TYPES: TypeName[] = ['int2', 'int4', 'int8b', 'int8n', 'float8', 'numeric', 'bool', 'text', 'timestamptz', 'date', 'uuid', 'bytea', 'jsonb'];
/** Server type OIDs a plan type may be applied to (int8b and int8n are two decodings of the same server type). */
export const OIDS: Record<TypeName, number[]> = {
  int2: [21], int4: [23], int8b: [20], int8n: [20], float8: [701], numeric: [1700], bool: [16], text: [25, 1043],
  timestamptz: [1184], date: [1082], uuid: [2950], bytea: [17], jsonb: [3802],
};
export const planKey = (p: Plan): string => p.map((c) => `${c.name}:${c.type}.${c.fmt === 'text' ? 't' : 'b'}`).join(',');

export type Variant = 'text' | 'binary';
export const VARIANTS: Variant[] = ['text', 'binary'];
export const BACKENDS = ['interp', 'jit', 'aot'] as const;
export type Backend = (typeof BACKENDS)[number];

export interface CellDef { id: string; kind: 'type' | 'mixed'; types: TypeName[]; ncols: number }
const typeCell = (t: TypeName): CellDef => ({ id: `T-${t}`, kind: 'type', types: [t, t, t, t], ncols: 4 });
export const CELLS: CellDef[] = [
  ...TYPES.map(typeCell),
  { id: 'M-4', kind: 'mixed', types: ['int4', 'int8b', 'text', 'timestamptz'], ncols: 4 },
  { id: 'M-12', kind: 'mixed', types: ['int2', 'int4', 'int8b', 'float8', 'numeric', 'bool', 'text', 'timestamptz', 'date', 'uuid', 'bytea', 'jsonb'], ncols: 12 },
];
export const planFor = (cell: CellDef, v: Variant): Plan => cell.types.map((t, i) => ({ name: `c${i}`, type: t, fmt: v }));
export const implName = (b: Backend, v: Variant) => `${b}-${v}`;
