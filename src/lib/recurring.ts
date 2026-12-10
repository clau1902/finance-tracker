/**
 * Detects recurring payments (rent, subscriptions, salary) from transaction
 * history. Pure: no database access.
 *
 * A series is recurring when one merchant (same `merchantKey`, type and
 * currency) shows up at least MIN_OCCURRENCES times at a steady weekly,
 * biweekly or monthly rhythm with steady amounts. Amounts that wander more (an
 * electricity bill) still count when the rhythm is perfect and there are at
 * least MIN_OCCURRENCES_VARIABLE of them; they are flagged `amountVaries`.
 *
 * Not detected: yearly or quarterly payments (not enough history in the
 * window), and payments whose merchant name changes each time. A series that
 * stopped is dropped once more than two intervals pass without a payment, so a
 * cancelled subscription disappears by itself.
 */
import { merchantKey } from "@/lib/categorize";

export type Frequency = "weekly" | "biweekly" | "monthly";
export type RecurringStatus = "on-track" | "late";

export interface RecurringInput {
  id: number;
  description: string;
  amount: number;
  type: "income" | "expense" | "transfer";
  date: Date;
  categoryId: number | null;
  categoryName?: string | null;
  currency: string;
}

export interface RecurringPayment {
  key: string;
  name: string;
  type: "income" | "expense";
  currency: string;
  frequency: Frequency;
  /** Median of the last three amounts, so a price rise shows up quickly. */
  amount: number;
  amountVaries: boolean;
  categoryId: number | null;
  categoryName: string | null;
  occurrences: number;
  lastDate: string; // YYYY-MM-DD
  nextDate: string; // YYYY-MM-DD
  /** "late": the next payment was due but has not appeared yet. */
  status: RecurringStatus;
}

export const MIN_OCCURRENCES = 3;
export const MIN_OCCURRENCES_VARIABLE = 4;
const FIXED_TOLERANCE = 0.15; // amounts within 15% of the median count as the same
const VARIABLE_TOLERANCE = 0.5;
const SHARE_IN_BAND = 0.75;

const DAY_MS = 24 * 60 * 60 * 1000;
const BANDS: Record<Frequency, [number, number]> = { weekly: [6, 8], biweekly: [13, 15], monthly: [27, 34] };
const NOMINAL_DAYS: Record<Frequency, number> = { weekly: 7, biweekly: 14, monthly: 30 };
const GRACE_DAYS: Record<Frequency, number> = { weekly: 2, biweekly: 3, monthly: 5 };
/** How many payments a year, for turning any frequency into a monthly cost. */
const PER_YEAR: Record<Frequency, number> = { weekly: 52, biweekly: 26, monthly: 12 };

export const BANK_REFERENCE = /\b[\w*#-]*\d{3,}[\w*#-]*\b/g;

/** Drops reference numbers banks append to descriptions ("NETFLIX.COM 2208" -> "NETFLIX.COM"). */
export function displayName(description: string): string {
  const cleaned = description.replace(BANK_REFERENCE, " ").replace(/\s+/g, " ").trim();
  return cleaned || description.trim();
}

const dayNumber = (d: Date) => Math.floor(d.getTime() / DAY_MS);
const fromDayNumber = (n: number) => new Date(n * DAY_MS);
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Same day-of-month one month on, clamped to the month's length (31 Jan -> 28 Feb). */
function addMonthUTC(d: Date): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), lastDay)));
}

function nextAfter(d: Date, frequency: Frequency): Date {
  if (frequency === "monthly") return addMonthUTC(d);
  return fromDayNumber(dayNumber(d) + NOMINAL_DAYS[frequency]);
}

function pickFrequency(medianInterval: number): Frequency | null {
  for (const f of Object.keys(BANDS) as Frequency[]) {
    const [lo, hi] = BANDS[f];
    if (medianInterval >= lo && medianInterval <= hi) return f;
  }
  return null;
}

export function detectRecurring(transactions: RecurringInput[], now: Date = new Date()): RecurringPayment[] {
  const groups = new Map<string, RecurringInput[]>();
  for (const t of transactions) {
    if (t.type === "transfer" || !(t.amount > 0)) continue;
    const key = merchantKey(t.description);
    if (!key) continue;
    const gk = `${t.type}|${t.currency}|${key}`;
    const list = groups.get(gk);
    if (list) list.push(t);
    else groups.set(gk, [t]);
  }

  const today = dayNumber(now);
  const found: RecurringPayment[] = [];

  for (const [gk, rows] of groups) {
    // One payment per day and amount: a double-posted charge must not look like a rhythm.
    const seen = new Set<string>();
    const txs = rows
      .filter((t) => {
        const k = `${dayNumber(t.date)}|${t.amount}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .sort((a, b) => a.date.getTime() - b.date.getTime());
    if (txs.length < MIN_OCCURRENCES) continue;

    const days = txs.map((t) => dayNumber(t.date));
    const intervals = days.slice(1).map((d, i) => d - days[i]);
    const frequency = pickFrequency(median(intervals));
    if (!frequency) continue;

    const [lo, hi] = BANDS[frequency];
    const inBand = intervals.filter((i) => i >= lo && i <= hi).length;
    if (inBand < Math.max(2, Math.ceil(SHARE_IN_BAND * intervals.length))) continue;

    const amounts = txs.map((t) => t.amount);
    const m = median(amounts);
    const within = (tol: number) => amounts.filter((a) => Math.abs(a - m) <= m * tol).length;
    const fixed = within(FIXED_TOLERANCE) >= Math.ceil(SHARE_IN_BAND * amounts.length);
    const variable =
      !fixed &&
      txs.length >= MIN_OCCURRENCES_VARIABLE &&
      inBand === intervals.length &&
      within(VARIABLE_TOLERANCE) >= Math.ceil(SHARE_IN_BAND * amounts.length);
    if (!fixed && !variable) continue;

    const last = txs[txs.length - 1];
    const daysSinceLast = today - dayNumber(last.date);
    if (daysSinceLast > NOMINAL_DAYS[frequency] * 2 + GRACE_DAYS[frequency]) continue; // stopped

    const next = nextAfter(last.date, frequency);
    const late = today > dayNumber(next) + GRACE_DAYS[frequency];
    const [type, currency] = gk.split("|") as ["income" | "expense", string];

    found.push({
      key: gk,
      name: displayName(last.description),
      type,
      currency,
      frequency,
      amount: Math.round(median(amounts.slice(-3)) * 100) / 100,
      amountVaries: variable,
      categoryId: last.categoryId,
      categoryName: last.categoryName ?? null,
      occurrences: txs.length,
      lastDate: isoDay(last.date),
      nextDate: isoDay(next),
      status: late ? "late" : "on-track",
    });
  }

  return found.sort((a, b) => a.nextDate.localeCompare(b.nextDate) || b.amount - a.amount);
}

/** What a payment costs (or brings in) per month, whatever its frequency. */
export function monthlyAmount(p: Pick<RecurringPayment, "amount" | "frequency">): number {
  return Math.round(((p.amount * PER_YEAR[p.frequency]) / 12) * 100) / 100;
}

/**
 * Expected payment dates from `from` to `to` (both inclusive, whole days, UTC).
 * A late payment is not predicted: it may already have been paid under another
 * name, and reserving money for it would be a guess.
 */
export function upcomingDates(p: RecurringPayment, from: Date, to: Date): string[] {
  if (p.status === "late") return [];
  const start = dayNumber(from);
  const end = dayNumber(to);
  const out: string[] = [];
  let d = new Date(`${p.nextDate}T00:00:00Z`);
  for (let i = 0; i < 40 && dayNumber(d) <= end; i++) {
    if (dayNumber(d) >= start) out.push(isoDay(d));
    d = nextAfter(d, p.frequency);
  }
  return out;
}
