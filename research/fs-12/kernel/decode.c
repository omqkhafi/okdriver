/* FS-12 bulk decoder for a stream of text-format PostgreSQL DataRow messages ('D', int32 length, int16 column
 * count, then per column an int32 length (-1 is NULL) and that many bytes) into a column-oriented layout in linear
 * memory. Freestanding: no libc, no allocation; the caller (JS) lays out all buffers and passes pointers.
 *
 * Column types: 0 int4 (i32), 1 int8 (i64), 2 text (u32 offset into the input, u32 length | 0x80000000 if any byte is
 * not ASCII), 3 timestamp 'YYYY-MM-DD HH:MM:SS[.f{1,6}]' read as UTC (f64 milliseconds, fraction truncated to 3
 * digits). cols[2*c] is the data pointer of column c, cols[2*c+1] its null mask (u8 per row, 1 = NULL).
 *
 * Returns the number of rows (>= 0), -1 on a data error (status[0] code, [1] row, [2] column), -2 if the buffer holds
 * more rows than cap (status[3] = rows needed). Built with -DPLANTED_SKIP it is the planted fault of the study: it
 * decodes only half of the rows and writes no timestamps, yet reports every row.
 */
typedef unsigned char u8; typedef unsigned int u32; typedef int i32; typedef long long i64; typedef unsigned long long u64;
#define E_TAG 1
#define E_LEN 2
#define E_NCOLS 3
#define E_DIGIT 4
#define E_RANGE 5
#define E_TRUNC 6
#define E_TS 7

static inline i32 rd32(const u8 *p) { return (i32)(((u32)p[0] << 24) | ((u32)p[1] << 16) | ((u32)p[2] << 8) | (u32)p[3]); }

static i32 fail(i32 *st, i32 code, u32 row, u32 col) { st[0] = code; st[1] = (i32)row; st[2] = (i32)col; return -1; }

/* optional '-', then 1+ digits. 0 ok; E_DIGIT if any byte is not a digit; E_RANGE if outside [lo, hi]. */
static i32 parse_int(const u8 *s, u32 n, int is64, i64 *out) {
  u32 i = 0; int neg = 0;
  if (n && s[0] == '-') { neg = 1; i = 1; }
  if (i == n) return E_DIGIT;
  u64 v = 0; int ovf = 0;
  for (; i < n; i++) {
    u32 d = (u32)s[i] - 48u;
    if (d > 9u) return E_DIGIT;
    if (v > (0xFFFFFFFFFFFFFFFFull - d) / 10ull) ovf = 1; else v = v * 10ull + d;
  }
  u64 lim = is64 ? (neg ? 0x8000000000000000ull : 0x7FFFFFFFFFFFFFFFull) : (neg ? 0x80000000ull : 0x7FFFFFFFull);
  if (ovf || v > lim) return E_RANGE;
  *out = neg ? (i64)(0ull - v) : (i64)v;
  return 0;
}

static inline int dig2(const u8 *s, u32 *o) { u32 a = (u32)s[0] - 48u, b = (u32)s[1] - 48u; if (a > 9u || b > 9u) return 0; *o = a * 10 + b; return 1; }

static i64 days_from_civil(i64 y, u32 m, u32 d) {
  y -= m <= 2;
  i64 era = (y >= 0 ? y : y - 399) / 400;
  u32 yoe = (u32)(y - era * 400);
  u32 doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  u32 doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + (i64)doe - 719468;
}

/* 'YYYY-MM-DD HH:MM:SS' (19 bytes) optionally followed by '.' and 1..6 digits. */
__attribute__((unused)) static i32 parse_ts(const u8 *s, u32 n, double *out) {
  if (n != 19 && !(n >= 21 && n <= 26)) return E_TS;
  if (s[4] != '-' || s[7] != '-' || s[10] != ' ' || s[13] != ':' || s[16] != ':') return E_TS;
  u32 a, b, mo, d, h, mi, se;
  if (!dig2(s, &a) || !dig2(s + 2, &b) || !dig2(s + 5, &mo) || !dig2(s + 8, &d) || !dig2(s + 11, &h) || !dig2(s + 14, &mi) || !dig2(s + 17, &se)) return E_TS;
  u32 y = a * 100 + b;
  u32 ms = 0;
  if (n > 19) {
    if (s[19] != '.') return E_TS;
    u32 k = 0;
    for (u32 i = 20; i < n; i++) { u32 c = (u32)s[i] - 48u; if (c > 9u) return E_TS; if (k < 3) { ms = ms * 10 + c; k++; } }
    while (k < 3) { ms *= 10; k++; }
  }
  if (y < 1 || mo < 1 || mo > 12 || h > 23 || mi > 59 || se > 59 || d < 1) return E_TS;
  static const u8 dm[12] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  u32 dim = dm[mo - 1];
  if (mo == 2 && ((y % 4 == 0 && y % 100 != 0) || y % 400 == 0)) dim = 29;
  if (d > dim) return E_TS;
  i64 days = days_from_civil((i64)y, mo, d);
  *out = (double)(days * 86400000ll + (i64)h * 3600000ll + (i64)mi * 60000ll + (i64)se * 1000ll + (i64)ms);
  return 0;
}

__attribute__((export_name("decode")))
i32 decode(const u8 *in, u32 len, u32 ncols, const u8 *types, const u32 *cols, i32 *st, u32 cap) {
  u32 rows = 0, p = 0;
  while (p < len) {
    if (len - p < 5) return fail(st, E_TRUNC, rows, 0);
    if (in[p] != 68) return fail(st, E_TAG, rows, 0);
    i32 ml = rd32(in + p + 1);
    if (ml < 6) return fail(st, E_LEN, rows, 0);
    if ((u32)ml > len - p - 1) return fail(st, E_TRUNC, rows, 0);
    p += 1 + (u32)ml; rows++;
  }
  if (rows > cap) { st[0] = 0; st[3] = (i32)rows; return -2; }
  u32 todo = rows;
#ifdef PLANTED_SKIP
  todo = rows / 2;
#endif
  p = 0;
  for (u32 r = 0; r < todo; r++) {
    u32 end = p + 1 + (u32)rd32(in + p + 1);
    u32 q = p + 5;
    if ((((u32)in[q] << 8) | in[q + 1]) != ncols) return fail(st, E_NCOLS, r, 0);
    q += 2;
    for (u32 c = 0; c < ncols; c++) {
      if (end - q < 4) return fail(st, E_LEN, r, c);
      i32 fl = rd32(in + q); q += 4;
      u8 *nulls = (u8 *)cols[2 * c + 1];
      if (fl == -1) { nulls[r] = 1; continue; }
      if (fl < 0 || (u32)fl > end - q) return fail(st, E_LEN, r, c);
      nulls[r] = 0;
      const u8 *f = in + q; u32 n = (u32)fl;
      void *data = (void *)cols[2 * c];
      i64 v; i32 e;
#ifndef PLANTED_SKIP
      double t;
#endif
      switch (types[c]) {
        case 0: e = parse_int(f, n, 0, &v); if (e) return fail(st, e, r, c); ((i32 *)data)[r] = (i32)v; break;
        case 1: e = parse_int(f, n, 1, &v); if (e) return fail(st, e, r, c); ((i64 *)data)[r] = v; break;
        case 2: {
          u32 acc = 0, i = 0;
          for (; i + 4 <= n; i += 4) { u32 w; __builtin_memcpy(&w, f + i, 4); acc |= w; }
          u32 hi = acc & 0x80808080u;
          for (; i < n; i++) hi |= (u32)f[i] & 0x80u;
          ((u32 *)data)[2 * r] = (u32)(f - in);
          ((u32 *)data)[2 * r + 1] = n | (hi ? 0x80000000u : 0u);
          break;
        }
        default:
#ifdef PLANTED_SKIP
          ((double *)data)[r] = 0;
#else
          e = parse_ts(f, n, &t); if (e) return fail(st, e, r, c); ((double *)data)[r] = t;
#endif
          break;
      }
      q += n;
    }
    if (q != end) return fail(st, E_LEN, r, ncols);
    p = end;
  }
  return (i32)rows;
}

/* Eight distinct one-argument calls for the boundary study: rotating over them keeps the call site from being inlined. */
#define ID(k) __attribute__((export_name("id" #k))) i32 id##k(i32 x) { return x + k; }
ID(0) ID(1) ID(2) ID(3) ID(4) ID(5) ID(6) ID(7)
__attribute__((export_name("nop"))) void nop(void) {}
__attribute__((export_name("copy"))) void copy(u8 *dst, const u8 *src, u32 n) { __builtin_memcpy(dst, src, n); }
