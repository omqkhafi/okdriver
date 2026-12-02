// The public API surface, shared by both variants. It reads the schema only through ./layer, which is the part
// the two variants implement differently: layer-inferred.ts computes, layer-generated.ts looks up.
import type { ColOf, ColValue, InsertOf, JoinOnRight, JoinTargets, RowOf, ScopeCol, TableName, UpdateOf } from "./layer";

export type Op = "=" | "<>" | ">" | "<" | ">=" | "<=" | "in" | "like" | "is";
type Ordered = number | bigint | string | Date;
/** The value an operator takes for a column of value type V; never makes the call a type error. */
export type OpValue<V, O extends Op> =
  O extends "=" | "<>" ? NonNullable<V>
  : O extends ">" | "<" | ">=" | "<=" ? ([NonNullable<V>] extends [Ordered] ? NonNullable<V> : never)
  : O extends "in" ? readonly NonNullable<V>[]
  : O extends "like" ? ([NonNullable<V>] extends [string] ? string : never)
  : O extends "is" ? ([null] extends [V] ? null : never)
  : never;

export type Row<Tabs extends string, Left extends string, Sel extends string> = {
  [Q in [Sel] extends [never] ? ScopeCol<Tabs> : Sel]: Q extends `${Left}.${string}` ? ColValue<Q> | null : ColValue<Q>;
};

export interface Select<Tabs extends string, Left extends string, Sel extends string> {
  columns<C extends ScopeCol<Tabs>>(...cols: C[]): Select<Tabs, Left, C>;
  join<J extends Exclude<JoinTargets<Tabs>, Tabs>, L extends ScopeCol<Tabs>>(table: J, left: L, right: JoinOnRight<J, L>): Select<Tabs | J, Left, Sel>;
  leftJoin<J extends Exclude<JoinTargets<Tabs>, Tabs>, L extends ScopeCol<Tabs>>(table: J, left: L, right: JoinOnRight<J, L>): Select<Tabs | J, Left | J, Sel>;
  where<C extends ScopeCol<Tabs>, O extends Op>(col: C, op: O, value: OpValue<ColValue<C>, O>): Select<Tabs, Left, Sel>;
  orderBy(col: ScopeCol<Tabs>, dir?: "asc" | "desc"): Select<Tabs, Left, Sel>;
  limit(n: number): Select<Tabs, Left, Sel>;
  rows(): Promise<Array<Row<Tabs, Left, Sel>>>;
  first(): Promise<Row<Tabs, Left, Sel> | undefined>;
}

export interface Returning<T extends string> {
  returning<C extends ColOf<T>>(...cols: C[]): { rows(): Promise<Array<{ [P in C]: RowOf<T>[P & keyof RowOf<T>] }>> };
  exec(): Promise<number>;
}
export interface Insert<T extends string> { values(row: InsertOf<T>): Returning<T> }
export interface UpdateWhere<T extends string> extends Returning<T> {
  where<C extends ColOf<T>, O extends Op>(col: C, op: O, value: OpValue<ColValue<`${T}.${C}`>, O>): UpdateWhere<T>;
}
export interface Update<T extends string> { set(row: UpdateOf<T>): UpdateWhere<T> }

export interface Db {
  select<T extends TableName>(from: T): Select<T, never, never>;
  insert<T extends TableName>(into: T): Insert<T>;
  update<T extends TableName>(table: T): Update<T>;
}
export declare const db: Db;
export type { TableName, ColOf, ScopeCol, ColValue };
