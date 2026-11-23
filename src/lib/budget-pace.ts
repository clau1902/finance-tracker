/**
 * Pure budget pace logic, shared by the budgets page and the alerts endpoint.
 *
 * Levels, most urgent first:
 *   over            spent more than the limit
 *   warning         used at least WARNING_PCT of the limit
 *   projected_over  still under, but at the current pace will exceed the limit by month end
 *   ok
 *
 * The projection is a straight line (spent so far / days elapsed x days in the
 * month). It is only offered for the current month and only once
 * MIN_DAYS_FOR_PROJECTION days have passed, because a single large payment on
 * day 1 would otherwise "project" to many times the limit. Lumpy categories
 * (rent, annual fees) will still project badly; recurring-payment detection
 * is the proper fix.
 */

export const WARNING_PCT = 80;
export const MIN_DAYS_FOR_PROJECTION = 5;

export type BudgetLevel = "ok" | "projected_over" | "warning" | "over";

/** Higher is more urgent. */
export const LEVEL_RANK: Record<BudgetLevel, number> = { ok: 0, projected_over: 1, warning: 2, over: 3 };

export interface PaceInput {
  limit: number;
  spent: number;
  month: number; // 1-12
  year: number;
  now?: Date;
}

export interface Pace {
  pct: number;
  level: BudgetLevel;
  remaining: number;
  isCurrentMonth: boolean;
  daysInMonth: number;
  /** Projected spend at month end; null for other months or when it is too early to tell. */
  projected: number | null;
  /** How far the projection exceeds the limit (0 when it does not). */
  projectedOverBy: number;
  /** What can still be spent per remaining day (today included); null unless current month and under limit. */
  dailyAllowance: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function computePace({ limit, spent, month, year, now = new Date() }: PaceInput): Pace {
  const daysInMonth = new Date(year, month, 0).getDate();
  const isCurrentMonth = now.getFullYear() === year && now.getMonth() + 1 === month;
  const remaining = limit - spent;
  const pct = limit > 0 ? (spent / limit) * 100 : 0;

  let projected: number | null = null;
  let dailyAllowance: number | null = null;

  if (isCurrentMonth) {
    const monthStart = new Date(year, month - 1, 1).getTime();
    const elapsedDays = (now.getTime() - monthStart) / DAY_MS; // fractional
    if (elapsedDays >= MIN_DAYS_FOR_PROJECTION) {
      projected = (spent / elapsedDays) * daysInMonth;
    }
    if (remaining > 0) {
      dailyAllowance = remaining / (daysInMonth - now.getDate() + 1);
    }
  }

  const projectedOverBy = projected !== null && limit > 0 ? Math.max(0, projected - limit) : 0;

  let level: BudgetLevel = "ok";
  if (limit > 0) {
    if (spent > limit) level = "over";
    else if (pct >= WARNING_PCT) level = "warning";
    else if (projectedOverBy > 0) level = "projected_over";
  }

  return { pct, level, remaining, isCurrentMonth, daysInMonth, projected, projectedOverBy, dailyAllowance };
}
