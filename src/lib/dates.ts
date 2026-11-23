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

/**
 * First instant of a calendar month in UTC. Transaction dates are stored and
 * parsed as UTC (see parseDate), so months must be bucketed in UTC too;
 * building bounds with local-time `new Date(year, month, 1)` shifts them by the
 * server's UTC offset and moves transactions near midnight into the wrong month.
 * `monthIndex` is 0-based and may overflow (-1 is December of the previous year).
 */
export function monthStartUTC(year: number, monthIndex: number): Date {
  return new Date(Date.UTC(year, monthIndex, 1));
}

/** Last millisecond of a calendar month in UTC (for inclusive `lte` filters). */
export function monthEndUTC(year: number, monthIndex: number): Date {
  return new Date(monthStartUTC(year, monthIndex + 1).getTime() - 1);
}
