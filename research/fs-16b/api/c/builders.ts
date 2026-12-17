// Formulation C: the floor. The same public surface as the baseline, written so that the compiler never relates a generic to the
// schema-wide column union (see layer.ts). where() is five overloads over per-operator value registries; join() looks the ON
// column up by (left column, joined table) in On; update().where() reads registries nested by table.
import type { ColValue, On, QCols, QLike, QNN, QNull, QOrd, ScopeCol, TLike, TNN, TNull, TOrd, TableInserts, TableName, TableRows, TableUpdates } from "./layer";

export type Op = "=" | "<>" | ">" | "<" | ">=" | "<=" | "in" | "like" | "is";

export type Row<Tabs extends string, Left extends string, Sel extends string> = {
  [Q in [Sel] extends [never] ? ScopeCol<Tabs> : Sel]: Q extends `${Left}.${string}` ? ColValue<Q> | null : ColValue<Q>;
};

export interface Select<Tabs extends string, Left extends string, Sel extends string> {
  columns<C extends keyof QCols>(...cols: (C & ScopeCol<Tabs>)[]): Select<Tabs, Left, C>;
  join<L extends keyof On, J extends keyof On[L] & string>(table: Exclude<J, Tabs>, left: L & ScopeCol<Tabs>, right: On[L][J]): Select<Tabs | J, Left, Sel>;
  leftJoin<L extends keyof On, J extends keyof On[L] & string>(table: Exclude<J, Tabs>, left: L & ScopeCol<Tabs>, right: On[L][J]): Select<Tabs | J, Left | J, Sel>;
  where<C extends keyof QNN>(col: C & ScopeCol<Tabs>, op: "=" | "<>", value: QNN[C]): Select<Tabs, Left, Sel>;
  where<C extends keyof QNN>(col: C & ScopeCol<Tabs>, op: "in", value: readonly QNN[C][]): Select<Tabs, Left, Sel>;
  where<C extends keyof QOrd>(col: C & ScopeCol<Tabs>, op: ">" | "<" | ">=" | "<=", value: QOrd[C]): Select<Tabs, Left, Sel>;
  where<C extends keyof QLike>(col: C & ScopeCol<Tabs>, op: "like", value: QLike[C]): Select<Tabs, Left, Sel>;
  where<C extends keyof QNull>(col: C & ScopeCol<Tabs>, op: "is", value: QNull[C]): Select<Tabs, Left, Sel>;
  orderBy(col: ScopeCol<Tabs>, dir?: "asc" | "desc"): Select<Tabs, Left, Sel>;
  limit(n: number): Select<Tabs, Left, Sel>;
  rows(): Promise<Array<Row<Tabs, Left, Sel>>>;
  first(): Promise<Row<Tabs, Left, Sel> | undefined>;
}

export interface Returning<T extends keyof TableRows> {
  returning<C extends keyof TableRows[T]>(...cols: C[]): { rows(): Promise<Array<{ [P in C]: TableRows[T][P] }>> };
  exec(): Promise<number>;
}
export interface Insert<T extends keyof TableInserts & keyof TableRows> { values(row: TableInserts[T]): Returning<T> }
export interface UpdateWhere<T extends keyof TableRows & keyof TNN> extends Returning<T> {
  where<C extends keyof TNN[T]>(col: C, op: "=" | "<>", value: TNN[T][C]): UpdateWhere<T>;
  where<C extends keyof TNN[T]>(col: C, op: "in", value: readonly TNN[T][C][]): UpdateWhere<T>;
  where<C extends keyof TOrd[T]>(col: C, op: ">" | "<" | ">=" | "<=", value: TOrd[T][C]): UpdateWhere<T>;
  where<C extends keyof TLike[T]>(col: C, op: "like", value: TLike[T][C]): UpdateWhere<T>;
  where<C extends keyof TNull[T]>(col: C, op: "is", value: TNull[T][C]): UpdateWhere<T>;
}
export interface Update<T extends keyof TableUpdates & keyof TableRows & keyof TNN> { set(row: TableUpdates[T]): UpdateWhere<T> }

export interface Db {
  select<T extends TableName>(from: T): Select<T, never, never>;
  insert<T extends TableName & keyof TableInserts>(into: T): Insert<T>;
  update<T extends TableName & keyof TableUpdates & keyof TNN>(table: T): Update<T>;
}
export declare const db: Db;
export type { TableName, ScopeCol, ColValue };
