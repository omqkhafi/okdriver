// Deep equality used by the equality gate. Object.is for numbers (so -0 differs from 0), bigint by value, Date by
// time, any ArrayBufferView by bytes, arrays and objects by own enumerable keys in order. `proto` also compares prototypes.
export function deepEq(a: unknown, b: unknown, proto = true): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object' || a === null || b === null) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  if (a instanceof Date) return b instanceof Date && Object.is(a.getTime(), b.getTime());
  if (ArrayBuffer.isView(a)) {
    if (!ArrayBuffer.isView(b)) return false;
    const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const v = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    if (u.length !== v.length) return false;
    for (let i = 0; i < u.length; i++) if (u[i] !== v[i]) return false;
    return true;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEq(a[i], b[i], proto)) return false;
    return true;
  }
  if (proto && Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  const ka = Object.keys(x);
  const kb = Object.keys(y);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return false;
    if (!deepEq(x[ka[i]!], y[kb[i]!], proto)) return false;
  }
  return true;
}

export interface Thrown { __error: string }
export function isThrown(o: unknown): o is Thrown {
  return typeof o === 'object' && o !== null && Object.keys(o).length === 1 && typeof (o as Thrown).__error === 'string';
}
/** Runs f; a thrown error becomes {__error: message} so a refusal can be compared like a value. */
export function attempt<I, O>(f: (i: I) => O, input: I): O | Thrown {
  try {
    return f(input);
  } catch (e) {
    return { __error: e instanceof Error ? e.message : String(e) };
  }
}
