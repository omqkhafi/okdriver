// Formulation B: formulation A plus On, the generated legal ON partners by (left column, joined table), and QJoinNames. schema.ts carries per-table row, insert and update types and lookup registries
// (columns, qualified columns, value of each qualified column, adjacent tables, legal ON pairs). This layer only looks them up.
import type { Adj, ColNames, On, QColNames, QCols, QJoinNames, QOps, TableInserts, TableRows, TableUpdates } from "./schema";

export type TableName = keyof TableRows & string;
export type ColOf<T extends string> = T extends keyof ColNames ? ColNames[T] : never;
export type ScopeCol<T extends string> = T extends keyof QColNames ? QColNames[T] : never;
export type ColValue<Q extends string> = Q extends keyof QCols ? QCols[Q] : never;
export type JoinTargets<T extends string> = T extends keyof Adj ? Adj[T] : never;
/** Columns of the tables in scope that have at least one legal ON partner in some adjacent table. */
export type JoinCol<T extends string> = T extends keyof QJoinNames ? QJoinNames[T] : never;
export type { On };
export type RowOf<T extends string> = T extends keyof TableRows ? TableRows[T] : never;
export type InsertOf<T extends string> = T extends keyof TableInserts ? TableInserts[T] : never;
export type UpdateOf<T extends string> = T extends keyof TableUpdates ? TableUpdates[T] : never;
/** The value an operator takes for a qualified column, looked up in the generated metadata; never makes the call a type error. */
export type OpArg<Q extends string, O extends string> = Q extends keyof QOps ? O extends keyof QOps[Q] ? QOps[Q][O] : never : never;
