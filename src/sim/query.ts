// Safe URL query-parameter parsing helpers for Foam and Splash tuning overrides.

/** Parses a non-negative finite number from a query string, clamping above by `max`. */
export function parseNonNegParam(
  q: URLSearchParams,
  key: string,
  fallback: number,
  max = Infinity,
): number {
  const raw = q.get(key);
  if (raw === null || raw.trim() === '') return fallback;
  const v = Number(raw);
  return Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : fallback;
}

/** Parses comma-separated numeric overrides, ignoring empty, whitespace, or non-finite entries. */
export function parseCsvParams(
  raw: string | null,
  maxLen: number,
  min = -Infinity,
): (number | undefined)[] {
  if (!raw) return [];
  return raw.split(',', maxLen).map((entry) => {
    if (entry.trim() === '') return undefined;
    const n = Number(entry);
    return Number.isFinite(n) ? Math.max(min, n) : undefined;
  });
}

/** Applies up to `count` parsed CSV values over a target array starting at `offset` in `raw`. */
export function applyCsvParams(
  target: number[],
  raw: string | null,
  min = -Infinity,
  offset = 0,
  count = target.length,
): void {
  const limit = Math.min(count, target.length);
  const parsed = parseCsvParams(raw, offset + limit, min);
  for (let i = 0; i < limit; i++) {
    const v = parsed[offset + i];
    if (v !== undefined) target[i] = v;
  }
}
