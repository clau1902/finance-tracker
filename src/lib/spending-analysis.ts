/**
 * Adding-up for the AI assistant's lookups. The sums are done here, over every
 * matching transaction, so the model quotes figures instead of adding up a
 * (possibly cut-off) list itself. Pure: no database access. Dates are bucketed
 * in UTC, like the rest of the app.
 */
import { merchantKey } from "@/lib/categorize";
import { convertToBase } from "@/lib/fx";
import { displayName, isoDay } from "@/lib/recurring";

export interface SpendRow {
  date: Date;
  amount: number;
  currency: string;
  category: string;
  description: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Rows with their amount expressed in `main`, so they can be added together. A
 * currency with no available rate is left out and reported, never added at face
 * value.
 */
export function toMain(rows: SpendRow[], main: string, rates: Record<string, number>) {
  const converted: SpendRow[] = [];
  const used = new Set<string>();
  const unconverted = new Set<string>();
  for (const r of rows) {
    const amount = convertToBase(r.amount, r.currency, main, rates);
    if (amount === null) {
      unconverted.add(r.currency);
      continue;
    }
    if (r.currency !== main) used.add(r.currency);
    converted.push({ ...r, amount, currency: main });
  }
  return { rows: converted, notes: conversionNotes(main, [...used], [...unconverted]) };
}

export function conversionNotes(main: string, converted: string[], unconverted: string[]): string[] {
  const notes: string[] = [];
  if (converted.length > 0) notes.push(`Amounts in ${converted.join(", ")} were converted to ${main} at today's exchange rate.`);
  if (unconverted.length > 0) notes.push(`Amounts in ${unconverted.join(", ")} could not be converted and are not included.`);
  return notes;
}

const total = (rows: SpendRow[]) => rows.reduce((sum, r) => sum + r.amount, 0);

function groupBy(rows: SpendRow[], key: (r: SpendRow) => string): Map<string, SpendRow[]> {
  const groups = new Map<string, SpendRow[]>();
  for (const r of rows) {
    const k = key(r);
    const list = groups.get(k);
    if (list) list.push(r);
    else groups.set(k, [r]);
  }
  return groups;
}

/** Total and count per category, biggest first. Rows must share one currency (see toMain). */
export function byCategory(rows: SpendRow[]) {
  return [...groupBy(rows, (r) => r.category)]
    .map(([category, list]) => ({ category, total: round2(total(list)), count: list.length }))
    .sort((a, b) => b.total - a.total);
}

const merchantOf = (r: SpendRow) => merchantKey(r.description) || r.description.trim().toLowerCase();

/** The name to show for a group of one merchant's rows: that of the latest one. */
function latestName(rows: SpendRow[]): string {
  const latest = rows.reduce((a, b) => (b.date > a.date ? b : a));
  return displayName(latest.description);
}

const MAX_MERCHANTS = 10;
const MAX_MONTHS = 24;

/** Everything about a set of matching transactions: how much, how often, when and where. */
export function summarize(rows: SpendRow[]) {
  const sorted = [...rows].sort((a, b) => a.date.getTime() - b.date.getTime());
  const months = [...groupBy(sorted, (r) => isoDay(r.date).slice(0, 7))].map(([month, list]) => ({
    month,
    total: round2(total(list)),
    count: list.length,
  }));
  const merchants = [...groupBy(sorted, merchantOf).values()]
    .map((list) => ({ name: latestName(list), total: round2(total(list)), count: list.length }))
    .sort((a, b) => b.total - a.total);
  const largest = sorted.reduce<SpendRow | null>((max, r) => (max === null || r.amount > max.amount ? r : max), null);

  return {
    count: sorted.length,
    total: round2(total(sorted)),
    average: sorted.length > 0 ? round2(total(sorted) / sorted.length) : 0,
    firstDate: sorted.length > 0 ? isoDay(sorted[0].date) : null,
    lastDate: sorted.length > 0 ? isoDay(sorted[sorted.length - 1].date) : null,
    largest: largest && { description: largest.description, amount: round2(largest.amount), date: isoDay(largest.date) },
    byMonth: months.slice(-MAX_MONTHS),
    byCategory: byCategory(sorted),
    /** Which merchants matched, so a search that caught something unexpected is visible. */
    merchants: merchants.slice(0, MAX_MERCHANTS),
    otherMerchants: Math.max(0, merchants.length - MAX_MERCHANTS),
  };
}

export interface YearMonth {
  year: number;
  month: number; // 1-12
}

export interface Period {
  month: string; // YYYY-MM
  from: Date;
  to: Date; // inclusive
  days: number;
}

export interface Comparison {
  earlier: Period;
  later: Period;
  /** True when the later month is still in progress, so only the same first days of each are compared. */
  sameDaysOnly: boolean;
}

function period({ year, month }: YearMonth, lastDay: number): Period {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const days = Math.min(lastDay, daysInMonth);
  return {
    month: `${year}-${String(month).padStart(2, "0")}`,
    from: new Date(Date.UTC(year, month - 1, 1)),
    to: new Date(Date.UTC(year, month - 1, days, 23, 59, 59, 999)),
    days,
  };
}

/**
 * The two stretches of time to compare, oldest first. A month in progress is not
 * set against a whole month (it would always look cheaper): both are cut at
 * today's day of the month. Returns null for the same month twice or a month
 * that has not started.
 */
export function comparisonPeriods(a: YearMonth, b: YearMonth, now: Date): Comparison | null {
  const index = (m: YearMonth) => m.year * 12 + m.month - 1;
  const current = index({ year: now.getFullYear(), month: now.getMonth() + 1 });
  if (index(a) === index(b) || index(a) > current || index(b) > current) return null;
  const [earlier, later] = index(a) < index(b) ? [a, b] : [b, a];
  const sameDaysOnly = index(later) === current;
  const lastDay = sameDaysOnly ? now.getDate() : 31;
  return { earlier: period(earlier, lastDay), later: period(later, lastDay), sameDaysOnly };
}

const MAX_CHANGES = 8;

function changes(earlier: SpendRow[], later: SpendRow[], key: (r: SpendRow) => string, name: (rows: SpendRow[]) => string) {
  const before = groupBy(earlier, key);
  const after = groupBy(later, key);
  return [...new Set([...before.keys(), ...after.keys()])]
    .map((k) => {
      const a = before.get(k) ?? [];
      const b = after.get(k) ?? [];
      return {
        name: name(b.length > 0 ? b : a),
        earlier: round2(total(a)),
        later: round2(total(b)),
        change: round2(total(b) - total(a)),
        earlierCount: a.length,
        laterCount: b.length,
      };
    })
    .filter((c) => c.change !== 0)
    .sort((x, y) => Math.abs(y.change) - Math.abs(x.change));
}

/** What moved between two periods, by category and by merchant, biggest change first. */
export function compareSpending(earlier: SpendRow[], later: SpendRow[]) {
  return {
    earlierTotal: round2(total(earlier)),
    laterTotal: round2(total(later)),
    change: round2(total(later) - total(earlier)),
    categoryChanges: changes(earlier, later, (r) => r.category, (rows) => rows[0].category).slice(0, MAX_CHANGES),
    merchantChanges: changes(earlier, later, merchantOf, latestName).slice(0, MAX_CHANGES),
  };
}
