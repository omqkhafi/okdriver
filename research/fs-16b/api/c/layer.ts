// Formulation C: the floor. Every lookup is a plain indexed access on a generated registry; no conditional type is evaluated on a
// generic whose constraint spans the schema, and no type parameter is constrained by the scope's column union (the scope is
// enforced on the argument, by intersecting the inferred literal with the columns of the tables in scope).
import type { ColNames, On, QColNames, QCols, QLike, QNN, QNull, QOrd, TLike, TNN, TNull, TOrd, TableInserts, TableRows, TableUpdates } from "./schema";

export type TableName = keyof TableRows & string;
export type ColOf<T extends keyof ColNames> = ColNames[T];
export type ScopeCol<T extends string> = T extends keyof QColNames ? QColNames[T] : never;
export type ColValue<Q extends string> = Q extends keyof QCols ? QCols[Q] : never;
export type { On, QCols, QLike, QNN, QNull, QOrd, TLike, TNN, TNull, TOrd, TableInserts, TableRows, TableUpdates };
