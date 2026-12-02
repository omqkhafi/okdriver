export function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  const n = s.length;
  if (n === 0) return NaN;
  return n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2;
}
/** |medianA - medianB| / mean(medianA, medianB): the null comparison of one candidate against itself. */
export function nullGap(a: number[], b: number[]): number {
  const x = median(a), y = median(b);
  return Math.abs(x - y) / ((x + y) / 2);
}
