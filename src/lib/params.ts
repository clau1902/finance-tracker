/** Strict positive-integer id from a route/query parameter. "12abc", "-1", "1.5" and "" give null. */
export function parseId(value: string | null | undefined): number | null {
  if (value == null || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Optional id query parameter: absent/empty gives `undefined` (no filter),
 * a malformed value gives `null` (caller should answer 400).
 */
export function parseOptionalId(value: string | null): number | undefined | null {
  if (value == null || value === "") return undefined;
  return parseId(value);
}

const MAX_LIMIT = 200;

/**
 * Reads `limit` (1..200, default 50) and `offset` (>= 0, default 0).
 * Returns null if either is present but not a valid integer in range.
 */
export function parsePagination(
  searchParams: URLSearchParams,
  defaultLimit = 50
): { limit: number; offset: number } | null {
  const rawLimit = searchParams.get("limit");
  const rawOffset = searchParams.get("offset");

  let limit = defaultLimit;
  if (rawLimit != null && rawLimit !== "") {
    if (!/^\d+$/.test(rawLimit)) return null;
    limit = Number(rawLimit);
    if (limit < 1 || limit > MAX_LIMIT) return null;
  }

  let offset = 0;
  if (rawOffset != null && rawOffset !== "") {
    if (!/^\d+$/.test(rawOffset)) return null;
    offset = Number(rawOffset);
    if (!Number.isSafeInteger(offset)) return null;
  }

  return { limit, offset };
}

/** Escapes LIKE/ILIKE wildcards so user text is matched literally (Postgres default escape is "\"). */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}
