// Shared by schema, layer, builders, call sites and tests.
declare const brand: unique symbol;
export type Id<T extends string> = number & { readonly [brand]: T };
export type Uuid<T extends string> = string & { readonly [brand]: T };
export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };
// A column in the inferred variant: t is the value type as read (null included), f is a union of flags:
// "p" primary key, "d" has a default (optional on insert), "g" generated (never written).
export type Column<T, F extends string = never> = { t: T; f: F };
export type Simplify<T> = { [K in keyof T]: T[K] };
// Strict identity: any, unknown and never are not equal to anything else.
export type Equal<X, Y> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false;
export type Expect<T extends true> = T;
