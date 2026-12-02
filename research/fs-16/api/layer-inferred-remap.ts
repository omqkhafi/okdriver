// Variant "inferred": every type below is computed from the Schema descriptor type at the point of use.
import type { Simplify } from "./common";
import type { Schema as S } from "./schema";

type Cols<T extends keyof S> = S[T]["columns"];
type V<X> = X extends { t: infer U } ? U : never; // value type of a column descriptor
type F<X> = X extends { f: infer U } ? U : never; // flags of a column descriptor
export type TableName = keyof S & string;
export type ColOf<T extends string> = T extends TableName ? keyof Cols<T> & string : never;
export type ScopeCol<T extends string> = T extends TableName ? `${T}.${keyof Cols<T> & string}` : never;
export type ColValue<Q extends string> = Q extends `${infer T}.${infer C}` ? T extends TableName ? C extends keyof Cols<T> ? V<Cols<T>[C]> : never : never : never;

type FkTargets<T extends TableName> = S[T]["fks"][keyof S[T]["fks"]] & string;
// Supplementary only. Foreign keys read from the other side through a key-remapped mapped type, built once.
// It looked like the obvious fix of the naive layer and was slower still (see the README).
type InboundMap = { [K in TableName as FkTargets<K>]: K };
export type JoinTargets<T extends string> = T extends TableName ? FkTargets<T> | (T extends keyof InboundMap ? InboundMap[T] : never) : never;
type TableOf<Q extends string> = Q extends `${infer T}.${string}` ? T : never;
type Mutual<L extends string, Rs extends string> = Rs extends Rs
  ? [NonNullable<ColValue<Rs>>] extends [NonNullable<ColValue<L>>] ? [NonNullable<ColValue<L>>] extends [NonNullable<ColValue<Rs>>] ? Rs : never : never
  : never;
export type JoinOnRight<J extends string, L extends string> = J extends JoinTargets<TableOf<L>> ? Mutual<L, ScopeCol<J>> : never;

export type RowOf<T extends string> = T extends TableName ? { [C in keyof Cols<T>]: V<Cols<T>[C]> } : never;
type Gen<T extends TableName> = { [C in keyof Cols<T>]: "g" extends F<Cols<T>[C]> ? C : never }[keyof Cols<T>];
type Pk<T extends TableName> = { [C in keyof Cols<T>]: "p" extends F<Cols<T>[C]> ? C : never }[keyof Cols<T>];
type Opt<T extends TableName> = { [C in keyof Cols<T>]: "d" extends F<Cols<T>[C]> ? C : null extends V<Cols<T>[C]> ? C : never }[keyof Cols<T>];
export type InsertOf<T extends string> = T extends TableName
  ? Simplify<{ [C in Exclude<keyof Cols<T>, Gen<T> | Opt<T>>]: V<Cols<T>[C]> } & { [C in Exclude<Opt<T>, Gen<T>>]?: V<Cols<T>[C]> }>
  : never;
export type UpdateOf<T extends string> = T extends TableName ? { [C in Exclude<keyof Cols<T>, Gen<T> | Pk<T>>]?: V<Cols<T>[C]> } : never;
