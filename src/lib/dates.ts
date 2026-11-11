const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Parses a date string, returning null if it isn't a valid date. */
export function parseDate(value: string): Date | null {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Parses the inclusive end of a date range. A date-only value such as
 * "2026-03-31" means the whole of that day, so it resolves to 23:59:59.999 UTC
 * instead of midnight (which would drop every transaction made on that day).
 * Values that already include a time are used as given.
 */
export function parseRangeEnd(value: string): Date | null {
  if (DATE_ONLY.test(value)) return parseDate(`${value}T23:59:59.999Z`);
  return parseDate(value);
}
