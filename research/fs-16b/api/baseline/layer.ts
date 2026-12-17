// Variant "generated": schema.ts carries per-table row, insert and update types and lookup registries
// (columns, qualified columns, value of each qualified column, adjacent tables, legal ON pairs). This layer only looks them up.
import type { Adj, ColNames, Pairs, QColNames, QCols, TableInserts, TableRows, TableUpdates } from "./schema";

export type TableName = keyof TableRows & string;
export type ColOf<T extends string> = T extends keyof ColNames ? ColNames[T] : never;
export type ScopeCol<T extends string> = T extends keyof QColNames ? QColNames[T] : never;
export type ColValue<Q extends string> = Q extends keyof QCols ? QCols[Q] : never;
export type JoinTargets<T extends string> = T extends keyof Adj ? Adj[T] : never;
export type JoinOnRight<J extends string, L extends string> = L extends keyof Pairs ? Extract<Pairs[L], ScopeCol<J>> : never;
export type RowOf<T extends string> = T extends keyof TableRows ? TableRows[T] : never;
export type InsertOf<T extends string> = T extends keyof TableInserts ? TableInserts[T] : never;
export type UpdateOf<T extends string> = T extends keyof TableUpdates ? TableUpdates[T] : never;
